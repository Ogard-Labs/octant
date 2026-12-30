import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import * as stashStorage from "../composer/composerStashStore";
import { appendComposerQuote } from "../composer/composerQuote";
import { observeResultQuoteSend, sentResultQuotes } from "../composer/resultQuoteDraft";
import {
  FolderlessThreadClientFailure,
  type FolderlessThreadClient,
} from "@octant/client-runtime/folderless-thread-client";
import { decodeThreadId, type ThreadId } from "@octant/contracts/thread-id";
import {
  MAX_FOLDERLESS_NAVIGATION_THREADS,
  decodeFolderlessAttachmentId,
  decodeFolderlessThreadBootstrap,
  decodeFolderlessThreadNavigation,
  decodeFolderlessThreadCommandResult,
  decodeFolderlessThreadEventFrame,
  decodeFolderlessThreadView,
  decodeFolderlessTurn,
  type FolderlessSubmissionId,
} from "@octant/contracts/folderless-threads";
import type { FolderlessThreadEventFrame, FolderlessThreadView } from "@octant/contracts";
import { act, renderHook, waitFor } from "@testing-library/react";
import { decodeSideChatDraftReturnReference, decodeUtcTimestamp } from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acceptFolderlessThreadEventFrame,
  createFolderlessThreadReadCursorStore,
  useFolderlessThreadController,
} from "./useFolderlessThreadController";
import { createComposerThreadDraftStore } from "../composer/composerThreadDraftStore";
import type { ThreadReadSync } from "../threads/threadReadSync";

const capability = "A".repeat(43);
const threadId = decodeThreadId("00000000-0000-4000-8000-000000000802");
const otherThreadId = decodeThreadId("00000000-0000-4000-8000-000000000803");
const now = "2026-07-19T12:00:00.000Z";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { promise, reject, resolve };
}

const bootstrap = () =>
  decodeFolderlessThreadBootstrap({
    settings: {
      defaultProviderInstanceId: "10000000-0000-4000-8000-000000000001",
      defaultModelId: "model-a",
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      defaultPersonalityInstructions: "Be calm.",
      version: 1,
      updatedAt: now,
    },
    threads: [
      {
        id: threadId,
        title: "Planning",
        lifecycle: "active",
        providerInstanceId: "10000000-0000-4000-8000-000000000001",
        modelId: "model-a",
        researchEnabled: false,
        researchRouting: "automatic",
        personalityInstructions: "Be calm.",
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: otherThreadId,
        title: "Research",
        lifecycle: "active",
        providerInstanceId: "10000000-0000-4000-8000-000000000001",
        modelId: "model-a",
        researchEnabled: false,
        researchRouting: "automatic",
        personalityInstructions: "Be calm.",
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    ],
  });

function threadView(sequence: number, followUpOpen = false): FolderlessThreadView {
  return decodeFolderlessThreadView({
    thread: bootstrap().threads[0]!,
    turns: [],
    lastSequence: sequence,
    contents: [],
    attachments: [],
    citations: [],
    workItems: [],
    workListVersion: 0,
    followUpVersion: followUpOpen ? 1 : 0,
    ...(followUpOpen
      ? {
          followUp: {
            threadId,
            state: "open",
            origin: "manual",
            reason: "Review the plan.",
            triggerSequence: 1,
            acknowledgedThroughSequence: 0,
            createdAt: now,
          },
        }
      : {}),
  });
}

function frame(sequence: number, thread = threadId): FolderlessThreadEventFrame {
  return decodeFolderlessThreadEventFrame({
    threadId: thread,
    sequence,
    event: {
      kind: "thread-updated",
      thread: { ...bootstrap().threads[0]!, version: sequence, updatedAt: now },
    },
  });
}

afterEach(() => vi.restoreAllMocks());

/** A store for a host this client has already seen, so threads past zero read as moved. */
function seenHostReadCursorStore() {
  const store = createFolderlessThreadReadCursorStore({
    getItem: () => null,
    setItem: () => undefined,
  });
  store.seedBaseline(0);
  return store;
}

function toolsOffTurn(submissionId: FolderlessSubmissionId) {
  return decodeFolderlessTurn({
    id: "00000000-0000-4000-8000-000000000901",
    threadId,
    submissionId,
    sequence: 1,
    userMessageRef: {
      contentId: "00000000-0000-4000-8000-000000000902",
      digest: "a".repeat(64),
      byteLength: 5,
    },
    attachmentIds: [],
    attempts: [],
    createdAt: now,
  });
}

describe("Chat in the shared sidebar", () => {
  const snapshot = bootstrap();
  const first = snapshot.threads[0]!;
  const row = {
    id: first.id,
    title: first.title,
    providerInstanceId: first.providerInstanceId,
    updatedAt: first.updatedAt,
    followUpOpen: true,
    lastSequence: 8,
  };
  const shell = (navigation: FolderlessThreadClient["navigation"]) =>
    createMockClient({
      bootstrap: vi.fn(async () => snapshot),
      navigation,
      thread: vi.fn(async () => threadView(8)),
      subscribe: vi.fn(async function* () {}),
    });

  it("follows one navigation read and its changes before opening Chat or settings", async () => {
    const navigation = vi
      .fn<FolderlessThreadClient["navigation"]>()
      .mockResolvedValueOnce(
        decodeFolderlessThreadNavigation({
          threads: [
            {
              ...row,
              awaitingInput: true,
              awaitingKind: "user-input",
              askEndsOnArchive: true,
              autoSettle: "never",
              branchedFrom: { threadId: otherThreadId },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        decodeFolderlessThreadNavigation({
          threads: [
            {
              ...row,
              id: otherThreadId,
              title: "Research",
              toolsOff: true,
              restartContinuationOff: true,
            },
          ],
        }),
      );
    const client = shell(navigation);
    const readCursorStore = seenHostReadCursorStore();
    const { result, rerender } = renderHook(
      ({ navigationOnly, changeRevision }) =>
        useFolderlessThreadController({
          client,
          readCursorStore,
          navigationOnly,
          changeRevision,
          navigationRefreshMs: 0,
        }),
      { initialProps: { navigationOnly: true, changeRevision: 0 } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.navigation).toMatchObject([
      {
        threadId,
        followUp: true,
        activity: "attention",
        awaitingKind: "user-input",
        askEndsOnArchive: true,
        unread: true,
        lineageParentThreadId: otherThreadId,
        autoSettle: "never",
      },
    ]);
    expect(navigation).toHaveBeenCalledOnce();
    rerender({ navigationOnly: true, changeRevision: 1 });
    await waitFor(() =>
      expect(result.current.navigation).toMatchObject([
        {
          threadId: otherThreadId,
          title: "Research",
          toolsOff: true,
          restartContinuationOff: true,
        },
      ]),
    );
    expect(await result.current.completeThread(otherThreadId)).toMatchObject({ status: "refused" });
    expect(client.bootstrap).not.toHaveBeenCalled();
    expect(client.thread).not.toHaveBeenCalled();
    expect(result.current.bootstrap).toBeUndefined();

    rerender({ navigationOnly: false, changeRevision: 1 });
    await waitFor(() => expect(result.current.bootstrap).toEqual(snapshot));
    rerender({ navigationOnly: true, changeRevision: 1 });
    rerender({ navigationOnly: false, changeRevision: 1 });
    expect(client.bootstrap).toHaveBeenCalledOnce();
    expect(navigation).toHaveBeenCalledTimes(2);
  });

  it("drops stale details after a change while Chat is closed and refreshes them on return", async () => {
    const navigation = vi
      .fn<FolderlessThreadClient["navigation"]>()
      .mockResolvedValueOnce(decodeFolderlessThreadNavigation({ threads: [row] }))
      .mockResolvedValueOnce(decodeFolderlessThreadNavigation({ threads: [] }));
    const client = shell(navigation);
    const { result, rerender } = renderHook(
      ({ navigationOnly, changeRevision }) =>
        useFolderlessThreadController({
          client,
          navigationOnly,
          changeRevision,
          navigationRefreshMs: 0,
        }),
      { initialProps: { navigationOnly: false, changeRevision: 0 } },
    );
    await waitFor(() => expect(result.current.bootstrap).toEqual(snapshot));
    rerender({ navigationOnly: true, changeRevision: 1 });
    await waitFor(() => expect(result.current.navigation).toHaveLength(0));
    expect(client.bootstrap).toHaveBeenCalledOnce();
    expect(result.current.bootstrap).toBeUndefined();
    const fresh = decodeFolderlessThreadBootstrap({
      settings: { ...snapshot.settings, version: 2, defaultModelId: "model-b" },
      threads: [],
    });
    vi.mocked(client.bootstrap).mockResolvedValue(fresh);
    rerender({ navigationOnly: false, changeRevision: 1 });
    await waitFor(() => expect(result.current.bootstrap).toEqual(fresh));
    expect(navigation).toHaveBeenCalledTimes(2);
  });

  it("reads the current thread for a sidebar command before full Chat details arrive", async () => {
    const client = shell(async () => decodeFolderlessThreadNavigation({ threads: [row] }));
    const { result } = renderHook(() =>
      useFolderlessThreadController({ client, navigationOnly: true, navigationRefreshMs: 0 }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(client.bootstrap).not.toHaveBeenCalled();
    await act(async () => {
      expect(await result.current.completeThread(threadId)).toMatchObject({ status: "ok" });
    });
    expect(client.execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.text.complete,
      threadId,
      expectedVersion: first.version,
    });
  });

  it("loads the active thread and settings even when the host opens on another mode", async () => {
    const pending = deferred<ReturnType<typeof decodeFolderlessThreadNavigation>>();
    const client = shell(() => pending.promise);
    const current = { ...snapshot, threads: [{ ...first, pinned: true as const }] };
    vi.mocked(client.bootstrap).mockResolvedValue(current);
    const { result, rerender } = renderHook(
      (open) =>
        useFolderlessThreadController({
          client,
          navigationOnly: true,
          navigationRefreshMs: 0,
          ...(open ? { activeThreadId: threadId } : {}),
        }),
      { initialProps: false },
    );
    expect(client.thread).not.toHaveBeenCalled();
    rerender(true);
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(threadId));
    await act(async () => pending.resolve(decodeFolderlessThreadNavigation({ threads: [row] })));
    expect(result.current.bootstrap).toEqual(current);
    expect(result.current.navigation).toMatchObject([{ threadId, pinned: true, followUp: true }]);
    expect(client.bootstrap).toHaveBeenCalledOnce();
  });

  it("keeps newer navigation when a detail read finishes after leaving Chat", async () => {
    const pending = deferred<typeof snapshot>();
    const client = shell(async () => decodeFolderlessThreadNavigation({ threads: [] }));
    vi.mocked(client.bootstrap).mockReturnValue(pending.promise);
    const { result, rerender } = renderHook(
      (revision) =>
        useFolderlessThreadController({
          client,
          navigationOnly: revision !== 0,
          changeRevision: revision,
          navigationRefreshMs: 0,
        }),
      { initialProps: 0 },
    );
    rerender(1);
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => pending.resolve(snapshot));
    expect(result.current.bootstrap).toBeUndefined();
    expect(result.current.navigation).toHaveLength(0);
  });

  it("keeps older Chats when the newest page may be incomplete", async () => {
    const page = Array.from({ length: MAX_FOLDERLESS_NAVIGATION_THREADS }, (_, i) => ({
      ...row,
      id: decodeThreadId(`82100000-0000-4000-8000-${String(i).padStart(12, "0")}`),
    }));
    const client = shell(async () => decodeFolderlessThreadNavigation({ threads: page }));
    vi.mocked(client.bootstrap).mockResolvedValue({
      ...snapshot,
      threads: [...page.map(({ id }) => ({ ...first, id })), first],
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        navigationOnly: true,
        navigationRefreshMs: 0,
        changeRevision: 0,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.navigation).toHaveLength(MAX_FOLDERLESS_NAVIGATION_THREADS + 1);
    expect(result.current.navigation.at(-1)?.threadId).toBe(threadId);
    expect(client.bootstrap).toHaveBeenCalledOnce();
  });
});

describe("useFolderlessThreadController", () => {
  it("opens a Tools off draft and only permits a deliberate text send to that thread", async () => {
    const view = decodeFolderlessThreadView({
      ...threadView(1),
      thread: { ...threadView(1).thread, toolsOff: true, restartContinuationOff: true },
    });
    const { thread } = view;
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    store.write("chat", threadId, { text: "  Hello  ", caretIndex: 5, stagedDropped: false });
    const execute = vi.fn<FolderlessThreadClient["execute"]>(async (command) => {
      if (command.kind === THREAD_COMMAND.text.createToolsOff) {
        return { kind: "thread-created", thread };
      }
      if (command.kind !== THREAD_COMMAND.text.sendToolsOffTurn)
        throw new Error("Unexpected command");
      return { kind: "turn-created", turn: toolsOffTurn(command.submissionId) };
    });
    const client = createMockClient({
      bootstrap: vi.fn(async () => ({ ...bootstrap(), threads: [thread] })),
      thread: vi.fn(async () => view),
      subscribe: vi.fn(async function* () {}),
      execute,
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        draftStore: store,
        navigationRefreshMs: 0,
      }),
    );
    await waitFor(() => expect(result.current.activeView).toEqual(view));
    expect(result.current.navigation[0]?.toolsOff).toBe(true);
    expect(result.current.pendingDraft).toBe("  Hello  ");
    await act(async () => {
      expect(await result.current.sendTurn("ordinary")).toBe(false);
      expect((await result.current.archiveThread(threadId)).status).toBe("refused");
      await result.current.execute({
        kind: THREAD_COMMAND.text.changeResearch,
        threadId,
        expectedVersion: thread.version,
        researchEnabled: true,
        researchRouting: "automatic",
      });
      await expect(
        result.current.upload({
          threadId,
          attachmentId: decodeFolderlessAttachmentId("00000000-0000-4000-8000-000000000904"),
          bytes: new Uint8Array([1]),
          displayName: "note.txt",
          mediaType: "text/plain",
        }),
      ).rejects.toThrow("Tools off");
    });
    expect(client.upload).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    await act(async () => {
      const created = await result.current.execute({
        kind: THREAD_COMMAND.text.createToolsOff,
        toolsOff: true,
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
        title: thread.title,
      });
      expect(created).toEqual({ kind: "thread-created", thread });
    });

    execute.mockRejectedValueOnce(new Error("Response lost."));
    await act(async () => expect(await result.current.sendToolsOffTurn?.()).toBe(false));
    const sent = execute.mock.calls[1]?.[0];
    expect(sent).toEqual({
      kind: THREAD_COMMAND.text.sendToolsOffTurn,
      threadId,
      prompt: "Hello",
      expectedVersion: thread.version,
      submissionId: expect.any(String),
    });
    expect(result.current.pendingDraft).toBe("  Hello  ");
    expect(result.current.lastExecuteError.current).toBe("Response lost.");
    act(() => void result.current.retry());
    await waitFor(() => expect(client.thread).toHaveBeenCalledTimes(2));
    expect(execute).toHaveBeenCalledTimes(2);
    await act(async () => expect(await result.current.sendToolsOffTurn?.()).toBe(true));
    expect(execute.mock.calls[2]?.[0]).toEqual(sent);
    expect(result.current.pendingDraft).toBe("");
  });

  it("keeps the first Tools off submission across the window and thread controllers", async () => {
    const base = threadView(1);
    const thread = { ...base.thread, toolsOff: true, restartContinuationOff: true } as const;
    const execute = vi.fn<FolderlessThreadClient["execute"]>(async (command) => {
      if (command.kind !== THREAD_COMMAND.text.sendToolsOffTurn)
        throw new Error("Unexpected command");
      return { kind: "turn-created", turn: toolsOffTurn(command.submissionId) };
    });
    execute.mockRejectedValueOnce(new Error("Response lost."));
    const client = createMockClient({
      bootstrap: vi.fn(async () => ({ ...bootstrap(), threads: [thread] })),
      thread: vi.fn(async () => ({ ...base, thread })),
      subscribe: vi.fn(async function* () {}),
      execute,
    });
    const draftStore = createComposerThreadDraftStore(memoryDraftStorage());
    const options = { client, draftStore, navigationRefreshMs: 0 };
    const windowController = renderHook(() => useFolderlessThreadController(options));
    const tab = renderHook(() =>
      useFolderlessThreadController({ ...options, activeThreadId: threadId }),
    );
    await waitFor(() => expect(tab.result.current.activeView?.thread.toolsOff).toBe(true));
    act(() => tab.result.current.setPendingDraft("Hello"));
    await act(async () => {
      const first = windowController.result.current.sendFirstToolsOffTurn;
      expect(await first(thread, "Previous text")).toBe(false);
      expect(execute).not.toHaveBeenCalled();
      expect(await first(thread, "Hello")).toBe(false);
    });
    expect(tab.result.current.pendingDraft).toBe("Hello");
    await act(async () => expect(await tab.result.current.sendToolsOffTurn?.()).toBe(true));
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[1]?.[0]).toEqual(execute.mock.calls[0]?.[0]);
    expect(tab.result.current.pendingDraft).toBe("");
  });

  it.each([false, true])(
    "reconciles a lost Tools off response on reload, keeping a later edit (%s)",
    async (edit) => {
      const base = threadView(1);
      const thread = { ...base.thread, toolsOff: true, restartContinuationOff: true } as const;
      let view = { ...base, thread };
      const client = createMockClient({
        bootstrap: vi.fn(async () => ({ ...bootstrap(), threads: [thread] })),
        thread: vi.fn(async () => view),
        subscribe: vi.fn(async function* () {}),
        execute: vi.fn<FolderlessThreadClient["execute"]>(async (command) => {
          if (command.kind !== THREAD_COMMAND.text.sendToolsOffTurn)
            throw new Error("Unexpected command");
          view = { ...view, turns: [toolsOffTurn(command.submissionId)] };
          throw new Error("Response lost.");
        }),
      });
      const draftStore = createComposerThreadDraftStore(memoryDraftStorage());
      const { result } = renderHook(() =>
        useFolderlessThreadController({
          activeThreadId: threadId,
          client,
          draftStore,
          navigationRefreshMs: 0,
        }),
      );
      await waitFor(() => expect(result.current.activeView?.thread.toolsOff).toBe(true));
      act(() => result.current.setPendingDraft("Hello"));
      await act(async () => expect(await result.current.sendToolsOffTurn?.()).toBe(false));
      if (edit) act(() => result.current.setPendingDraft("Next"));
      act(() => void result.current.retry());
      await waitFor(() => expect(result.current.activeView?.turns).toHaveLength(1));
      expect(result.current.pendingDraft).toBe(edit ? "Next" : "");
      expect(client.execute).toHaveBeenCalledOnce();
    },
  );

  it("shares read cursors without sharing active views across controllers", async () => {
    const readCursorStore = createFolderlessThreadReadCursorStore();
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation: vi.fn(async () =>
        decodeFolderlessThreadNavigation({
          threads: bootstrap().threads.map((thread, index) => ({
            id: thread.id,
            title: thread.title,
            providerInstanceId: thread.providerInstanceId,
            updatedAt: thread.updatedAt,
            lastSequence: index === 0 ? 5 : 7,
            followUpOpen: true,
          })),
        }),
      ),
      thread: vi.fn(async (requestedThreadId) =>
        decodeFolderlessThreadView({
          ...threadView(String(requestedThreadId) === String(threadId) ? 5 : 7, true),
          thread:
            String(requestedThreadId) === String(threadId)
              ? bootstrap().threads[0]!
              : bootstrap().threads[1]!,
        }),
      ),
      subscribe: vi.fn(async function* () {}),
    });
    const { result } = renderHook(() => ({
      sidebar: useFolderlessThreadController({ client, readCursorStore }),
      firstTab: useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        readCursorStore,
      }),
      secondTab: useFolderlessThreadController({
        activeThreadId: otherThreadId,
        client,
        readCursorStore,
      }),
    }));

    await waitFor(() => expect(result.current.firstTab.activeView?.thread.id).toBe(threadId));
    await waitFor(() => expect(result.current.secondTab.activeView?.thread.id).toBe(otherThreadId));
    await waitFor(() =>
      expect(result.current.sidebar.navigation).toEqual([
        {
          followUp: true,
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          threadId: String(threadId),
          title: "Planning",
          unread: false,
          updatedAt: now,
        },
        {
          followUp: true,
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          threadId: String(otherThreadId),
          title: "Research",
          unread: false,
          updatedAt: now,
        },
      ]),
    );
    expect(result.current.firstTab.activeView?.thread.id).toBe(threadId);
    expect(result.current.secondTab.activeView?.thread.id).toBe(otherThreadId);
  });

  it("bootstraps once and exposes unread separately from durable follow-up", async () => {
    const readCursorStore = seenHostReadCursorStore();
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation: vi.fn(async () =>
        decodeFolderlessThreadNavigation({
          threads: bootstrap().threads.map((thread, index) => ({
            id: thread.id,
            title: thread.title,
            providerInstanceId: thread.providerInstanceId,
            updatedAt: thread.updatedAt,
            lastSequence: index === 0 ? 2 : 3,
            followUpOpen: index === 0,
          })),
        }),
      ),
      thread: vi.fn(async (requestedThreadId) =>
        String(requestedThreadId) === String(threadId)
          ? threadView(2, true)
          : decodeFolderlessThreadView({
              ...threadView(3),
              thread: bootstrap().threads[1]!,
            }),
      ),
      subscribe: vi.fn(async function* () {}),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        readCursorStore,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(client.bootstrap).toHaveBeenCalledTimes(1);
    expect(result.current.navigation).toEqual([
      {
        followUp: true,
        providerInstanceId: "10000000-0000-4000-8000-000000000001",
        threadId: String(threadId),
        title: "Planning",
        unread: false,
        updatedAt: now,
      },
      {
        followUp: false,
        providerInstanceId: "10000000-0000-4000-8000-000000000001",
        threadId: String(otherThreadId),
        title: "Research",
        unread: true,
        updatedAt: now,
      },
    ]);
  });

  it("uses the authoritative thread view timestamp after later activity", async () => {
    const later = "2026-08-14T16:00:00.000Z";
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation: vi.fn(async () =>
        decodeFolderlessThreadNavigation({
          threads: bootstrap().threads.map((thread, index) => ({
            id: thread.id,
            title: thread.title,
            providerInstanceId: thread.providerInstanceId,
            updatedAt: index === 0 ? later : thread.updatedAt,
            lastSequence: index === 0 ? 4 : 3,
            followUpOpen: index === 0,
          })),
        }),
      ),
      thread: vi.fn(async (requestedThreadId) =>
        String(requestedThreadId) === String(threadId)
          ? decodeFolderlessThreadView({
              ...threadView(4, true),
              thread: { ...bootstrap().threads[0]!, updatedAt: later, version: 2 },
            })
          : decodeFolderlessThreadView({
              ...threadView(3),
              thread: bootstrap().threads[1]!,
            }),
      ),
      subscribe: vi.fn(async function* () {}),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(
      result.current.navigation.find((item) => item.threadId === String(threadId)),
    ).toMatchObject({
      updatedAt: later,
    });
    expect(
      result.current.navigation.find((item) => item.threadId === String(otherThreadId)),
    ).toMatchObject({
      updatedAt: now,
    });
  });

  it("refreshes inactive thread summaries without marking them read", async () => {
    let otherSequence = 0;
    let otherFollowUp = false;
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation: vi.fn(async () =>
        decodeFolderlessThreadNavigation({
          threads: bootstrap().threads.map((thread, index) => ({
            id: thread.id,
            title: thread.title,
            providerInstanceId: thread.providerInstanceId,
            updatedAt: thread.updatedAt,
            lastSequence: index === 0 ? 0 : otherSequence,
            followUpOpen: index === 0 ? false : otherFollowUp,
          })),
        }),
      ),
      thread: vi.fn(async (requestedThreadId) =>
        String(requestedThreadId) === String(threadId)
          ? threadView(0)
          : decodeFolderlessThreadView({
              ...threadView(otherSequence, otherFollowUp),
              thread: bootstrap().threads[1]!,
            }),
      ),
      subscribe: vi.fn(async function* () {}),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        navigationRefreshMs: 10,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.navigation[1]?.unread).toBe(false));
    expect(client.thread).not.toHaveBeenCalled();

    otherSequence = 3;
    otherFollowUp = true;

    await waitFor(() =>
      expect(result.current.navigation[1]).toMatchObject({ followUp: true, unread: true }),
    );
    expect(client.thread).not.toHaveBeenCalled();
  });

  it("pauses inactive-thread polling while the document is hidden", async () => {
    const originalVisibility = document.visibilityState;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    try {
      const threadRead = vi.fn(async (requestedThreadId: ThreadId) =>
        decodeFolderlessThreadView({
          ...threadView(1),
          thread:
            String(requestedThreadId) === String(threadId)
              ? bootstrap().threads[0]!
              : bootstrap().threads[1]!,
        }),
      );
      const client = createMockClient({
        bootstrap: vi.fn(async () => bootstrap()),
        navigation: vi.fn(async () =>
          decodeFolderlessThreadNavigation({
            threads: bootstrap().threads.map((thread) => ({
              id: thread.id,
              title: thread.title,
              providerInstanceId: thread.providerInstanceId,
              updatedAt: thread.updatedAt,
              lastSequence: 1,
              followUpOpen: false,
            })),
          }),
        ),
        thread: threadRead,
        subscribe: vi.fn(async function* () {}),
      });
      const { unmount } = renderHook(() =>
        useFolderlessThreadController({
          client,
          navigationRefreshMs: 10,
          serverUrl: "http://127.0.0.1",
          windowCapability: capability,
        }),
      );

      await waitFor(() => expect(client.bootstrap).toHaveBeenCalledOnce());
      expect(threadRead).not.toHaveBeenCalled();

      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      });
      document.dispatchEvent(new Event("visibilitychange"));
      await waitFor(() => expect(client.navigation).toHaveBeenCalled());
      unmount();
    } finally {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: originalVisibility,
      });
    }
  });

  it("does not refresh Chat navigation while its mode is inactive", async () => {
    const navigation = vi.fn(async () => decodeFolderlessThreadNavigation({ threads: [] }));
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation,
      thread: vi.fn(async () => threadView(0)),
      subscribe: vi.fn(async function* () {}),
    });
    const { unmount } = renderHook(() =>
      useFolderlessThreadController({
        client,
        navigationRefreshMs: 0,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(client.bootstrap).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(navigation).not.toHaveBeenCalled();
    unmount();
  });

  it("reads the list once it is ready, before any change notice, and shows the host's read state", async () => {
    // A host that has just started has no change to announce. A window opened
    // then showed every thread as read, and kept this device's own stale Mark
    // as unread over what its person had since read elsewhere.
    const saved = new Map<string, string>();
    const readCursorStore = createFolderlessThreadReadCursorStore({
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => void saved.set(key, value),
    });
    readCursorStore.seedBaseline(0);
    readCursorStore.unmark(otherThreadId);
    const readSync: ThreadReadSync = {
      forMode: () => ({
        moved: () => undefined,
        markedUnread: () => undefined,
        flush: () => undefined,
      }),
      observe: () => undefined,
      pendingMarkedUnread: () => false,
      readSinceHostMark: () => false,
      subscribe: () => () => undefined,
      flush: async () => undefined,
    };
    const navigation = vi.fn(async () =>
      decodeFolderlessThreadNavigation({
        threads: bootstrap().threads.map((thread) => ({
          id: thread.id,
          title: thread.title,
          providerInstanceId: thread.providerInstanceId,
          updatedAt: thread.updatedAt,
          lastSequence: 9,
          followUpOpen: false,
          readThrough: String(thread.id) === String(threadId) ? 0 : 9,
        })),
      }),
    );
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation,
      thread: vi.fn(async () => threadView(0)),
      subscribe: vi.fn(async function* () {}),
    });
    const { result, unmount } = renderHook(() =>
      useFolderlessThreadController({
        client,
        changeRevision: 0,
        navigationRefreshMs: 0,
        readCursorStore,
        readSync,
      }),
    );
    const row = (id: ThreadId) =>
      result.current.navigation.find((thread) => String(thread.threadId) === String(id));

    await waitFor(() => expect(row(threadId)?.unread).toBe(true));
    expect(row(otherThreadId)?.unread).toBe(false);
    expect(navigation).toHaveBeenCalledOnce();
    unmount();
  });

  it.each(["responds", "fails"])(
    "coalesces a burst into one fresh read when the pending read %s",
    async (outcome) => {
      const timerRead = deferred<ReturnType<typeof decodeFolderlessThreadNavigation>>();
      const revisionRead = deferred<ReturnType<typeof decodeFolderlessThreadNavigation>>();
      const navigation = vi
        .fn(async () => decodeFolderlessThreadNavigation({ threads: [] }))
        .mockImplementationOnce(() => timerRead.promise)
        .mockImplementationOnce(() => revisionRead.promise);
      const client = createMockClient({
        bootstrap: vi.fn(async () => bootstrap()),
        navigation,
        thread: vi.fn(async () => threadView(0)),
        subscribe: vi.fn(async function* () {}),
      });
      const { result, rerender, unmount } = renderHook(
        ({ changeRevision }) =>
          useFolderlessThreadController({
            changeRevision,
            client,
            navigationRefreshMs: 60_000,
            serverUrl: "http://127.0.0.1",
            windowCapability: capability,
          }),
        { initialProps: { changeRevision: 0 } },
      );
      await waitFor(() => expect(navigation).toHaveBeenCalledOnce());

      for (let changeRevision = 1; changeRevision <= 50; changeRevision++) {
        rerender({ changeRevision });
      }
      expect(navigation).toHaveBeenCalledOnce();
      if (outcome === "fails") timerRead.reject(new Error("host restarted"));
      else timerRead.resolve(decodeFolderlessThreadNavigation({ threads: [] }));
      await waitFor(() => expect(navigation).toHaveBeenCalledTimes(2));
      const threads = bootstrap().threads;
      revisionRead.resolve(
        decodeFolderlessThreadNavigation({
          threads: threads.map((thread) => ({
            id: thread.id,
            title: thread.title,
            providerInstanceId: thread.providerInstanceId,
            updatedAt: "2026-07-19T12:02:00.000Z",
            lastSequence: 2,
            followUpOpen: false,
          })),
        }),
      );
      await waitFor(() => expect(result.current.navigation[0]?.updatedAt).toContain("12:02"));
      expect(navigation).toHaveBeenCalledTimes(2);
      unmount();
    },
  );

  it("cancels navigation and drops a queued refresh when the window closes", async () => {
    const reading = deferred<ReturnType<typeof decodeFolderlessThreadNavigation>>();
    const navigation = vi.fn<FolderlessThreadClient["navigation"]>(() => reading.promise);
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation,
      thread: vi.fn(async () => threadView(0)),
      subscribe: vi.fn(async function* () {}),
    });
    const { rerender, unmount } = renderHook(
      ({ changeRevision }) =>
        useFolderlessThreadController({ client, changeRevision, navigationRefreshMs: 0 }),
      { initialProps: { changeRevision: 1 } },
    );
    await waitFor(() => expect(navigation).toHaveBeenCalledOnce());
    rerender({ changeRevision: 2 });
    const signal = navigation.mock.calls[0]?.[0];
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => reading.resolve(decodeFolderlessThreadNavigation({ threads: [] })));
    expect(navigation).toHaveBeenCalledOnce();
  });

  it("holds hidden-window invalidations and catches up once when visible", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const navigation = vi.fn(async () => decodeFolderlessThreadNavigation({ threads: [] }));
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation,
      thread: vi.fn(async () => threadView(0)),
      subscribe: vi.fn(async function* () {}),
    });
    const { result, rerender, unmount } = renderHook(
      ({ changeRevision }) =>
        useFolderlessThreadController({ client, changeRevision, navigationRefreshMs: 0 }),
      { initialProps: { changeRevision: 1 } },
    );
    try {
      await waitFor(() => expect(result.current.status).toBe("ready"));
      rerender({ changeRevision: 2 });
      rerender({ changeRevision: 3 });
      expect(navigation).not.toHaveBeenCalled();
      visibility.mockReturnValue("visible");
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
      expect(navigation).toHaveBeenCalledOnce();
    } finally {
      unmount();
      visibility.mockRestore();
    }
  });

  it("keeps the last authoritative navigation facts when a refresh fails", async () => {
    const readCursorStore = seenHostReadCursorStore();
    const navigation = vi
      .fn()
      .mockResolvedValueOnce(
        decodeFolderlessThreadNavigation({
          threads: [
            {
              id: threadId,
              title: "Planning",
              providerInstanceId: "10000000-0000-4000-8000-000000000001",
              updatedAt: now,
              lastSequence: 2,
              followUpOpen: true,
            },
          ],
        }),
      )
      .mockRejectedValue(new Error("navigation unavailable"));
    const client = createMockClient({
      bootstrap: vi.fn(async () =>
        decodeFolderlessThreadBootstrap({ ...bootstrap(), threads: [bootstrap().threads[0]!] }),
      ),
      navigation,
      thread: vi.fn(async () => threadView(0)),
      subscribe: vi.fn(async function* () {}),
    });
    const { result, unmount } = renderHook(() =>
      useFolderlessThreadController({
        client,
        readCursorStore,
        navigationRefreshMs: 10,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.navigation[0]).toMatchObject({ followUp: true }));
    await waitFor(() => expect(navigation.mock.calls.length).toBeGreaterThan(1));
    expect(result.current.navigation[0]).toMatchObject({ followUp: true, unread: true });
    unmount();
  });

  it("holds a thread the user marked unread until they explicitly read it again", async () => {
    // With no sequence advanced this sitting, dropping the cursor alone leaves
    // the comparison at zero-over-zero and the click does visibly nothing.
    const readCursorStore = createFolderlessThreadReadCursorStore();
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation: vi.fn(async () =>
        decodeFolderlessThreadNavigation({
          threads: bootstrap().threads.map((thread) => ({
            id: thread.id,
            title: thread.title,
            providerInstanceId: thread.providerInstanceId,
            updatedAt: thread.updatedAt,
            lastSequence: 0,
            followUpOpen: false,
          })),
        }),
      ),
      thread: vi.fn(async () => threadView(0)),
      subscribe: vi.fn(async function* () {}),
    });
    const { result } = renderHook(() => useFolderlessThreadController({ client, readCursorStore }));
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));

    act(() => readCursorStore.unmark(threadId));
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));

    act(() => result.current.markThreadRead(threadId));
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));
  });

  it("starts a first look at a host with nothing to review, and reads only what moves after it as unread", async () => {
    const readCursorStore = createFolderlessThreadReadCursorStore({
      getItem: () => null,
      setItem: () => undefined,
    });
    let position = 7;
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation: vi.fn(async () =>
        decodeFolderlessThreadNavigation({
          threads: bootstrap().threads.map((thread) => ({
            id: thread.id,
            title: thread.title,
            providerInstanceId: thread.providerInstanceId,
            updatedAt: thread.updatedAt,
            lastSequence: position,
            followUpOpen: false,
          })),
        }),
      ),
      thread: vi.fn(async () => threadView(0)),
      subscribe: vi.fn(async function* () {}),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({ client, readCursorStore, navigationRefreshMs: 10 }),
    );
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));

    position = 12;
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));
  });

  it("reads a host's first turn as unread when its first look listed no threads", async () => {
    const readCursorStore = createFolderlessThreadReadCursorStore({
      getItem: () => null,
      setItem: () => undefined,
    });
    let listed = false;
    const navigation = vi.fn(async () =>
      decodeFolderlessThreadNavigation({
        threads: listed
          ? bootstrap().threads.map((thread) => ({
              id: thread.id,
              title: thread.title,
              providerInstanceId: thread.providerInstanceId,
              updatedAt: thread.updatedAt,
              lastSequence: 12,
              followUpOpen: false,
            }))
          : [],
      }),
    );
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation,
      thread: vi.fn(async () => threadView(0)),
      subscribe: vi.fn(async function* () {}),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({ client, readCursorStore, navigationRefreshMs: 10 }),
    );
    await waitFor(() => expect(navigation).toHaveBeenCalled());

    listed = true;
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));
  });

  it("cancels inactive-thread refresh scheduling on unmount", async () => {
    vi.useFakeTimers();
    try {
      const pending = deferred<FolderlessThreadView>();
      const client = createMockClient({
        bootstrap: vi.fn(async () =>
          decodeFolderlessThreadBootstrap({ ...bootstrap(), threads: [bootstrap().threads[0]!] }),
        ),
        navigation: vi.fn(async () =>
          decodeFolderlessThreadNavigation({
            threads: [
              {
                id: threadId,
                title: "Planning",
                providerInstanceId: "10000000-0000-4000-8000-000000000001",
                updatedAt: now,
                lastSequence: 0,
                followUpOpen: false,
              },
            ],
          }),
        ),
        thread: vi.fn(() => pending.promise),
        subscribe: vi.fn(async function* () {}),
      });
      const { unmount } = renderHook(() =>
        useFolderlessThreadController({
          client,
          navigationRefreshMs: 10,
          serverUrl: "http://127.0.0.1",
          windowCapability: capability,
        }),
      );
      await act(async () => Promise.resolve());
      expect(client.navigation).toHaveBeenCalledTimes(1);

      unmount();
      await act(async () => vi.advanceTimersByTimeAsync(100));
      expect(client.navigation).toHaveBeenCalledTimes(1);
      pending.resolve(threadView(1));
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes a thread's rest from the navigation read, so a reopen elsewhere reaches this sidebar", async () => {
    let completedAt: ReturnType<typeof decodeUtcTimestamp> | undefined = decodeUtcTimestamp(
      "2026-09-01T10:00:00.000Z",
    );
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation: vi.fn(async () =>
        decodeFolderlessThreadNavigation({
          threads: bootstrap().threads.map((thread) => ({
            id: thread.id,
            title: thread.title,
            providerInstanceId: thread.providerInstanceId,
            updatedAt: thread.updatedAt,
            lastSequence: 0,
            followUpOpen: false,
            ...(completedAt === undefined ? {} : { completedAt }),
          })),
        }),
      ),
      thread: vi.fn(async () => threadView(0)),
      subscribe: vi.fn(async function* () {}),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        navigationRefreshMs: 10,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() =>
      expect(result.current.navigation[0]?.completedAt).toBe("2026-09-01T10:00:00.000Z"),
    );

    completedAt = undefined;
    await waitFor(() => expect(result.current.navigation[0]?.completedAt).toBeUndefined());
  });

  it("takes a thread's pin from the navigation read, so a pin set elsewhere reaches this sidebar", async () => {
    let pinned = true;
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation: vi.fn(async () =>
        decodeFolderlessThreadNavigation({
          threads: bootstrap().threads.map((thread) => ({
            id: thread.id,
            title: thread.title,
            providerInstanceId: thread.providerInstanceId,
            updatedAt: thread.updatedAt,
            lastSequence: 0,
            followUpOpen: false,
            ...(pinned ? { pinned: true } : {}),
          })),
        }),
      ),
      thread: vi.fn(async () => threadView(0)),
      subscribe: vi.fn(async function* () {}),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        navigationRefreshMs: 10,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.navigation[0]?.pinned).toBe(true));

    pinned = false;
    await waitFor(() => expect(result.current.navigation[0]?.pinned).toBeUndefined());
  });

  it("sends a pin Undo at the answered version even if another window changed the thread", async () => {
    const listed = bootstrap().threads[0];
    const execute = vi.fn<FolderlessThreadClient["execute"]>(async () => {
      throw new Error("The thread changed.");
    });
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () =>
        decodeFolderlessThreadView({ ...threadView(1), thread: { ...listed, version: 8 } }),
      ),
      subscribe: vi.fn(async function* () {}),
      execute,
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const reads = vi.mocked(client.bootstrap).mock.calls.length;
    await act(async () => {
      expect(
        await result.current.setThreadPin(threadId, false, threadView(1).thread.version),
      ).toMatchObject({ status: "refused" });
    });
    expect(execute).toHaveBeenCalledExactlyOnceWith({
      kind: THREAD_COMMAND.text.pin,
      threadId,
      expectedVersion: threadView(1).thread.version,
      pinned: false,
    });
    expect(vi.mocked(client.bootstrap).mock.calls.length).toBeGreaterThan(reads);
  });

  it("pins and archives the open thread with the version the host holds, and lists it as the host answers", async () => {
    const listed = bootstrap().threads[0];
    if (listed === undefined) throw new Error("The fixture lists no thread.");
    const execute = vi.fn<FolderlessThreadClient["execute"]>(async (command) =>
      decodeFolderlessThreadCommandResult({
        kind: "thread-updated",
        thread: {
          ...listed,
          version: 6,
          ...(command.kind === THREAD_COMMAND.text.pin && command.pinned ? { pinned: true } : {}),
          ...(command.kind === THREAD_COMMAND.text.changeLifecycle
            ? { lifecycle: command.lifecycle }
            : {}),
        },
      }),
    );
    // Another window moved the thread on: the host's copy is at version 5
    // while this window's bootstrap still lists version 1.
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () =>
        decodeFolderlessThreadView({ ...threadView(1), thread: { ...listed, version: 5 } }),
      ),
      subscribe: vi.fn(async function* () {}),
      execute,
    });
    // A command on the open thread reloads no list, so the answer is all
    // this window has to draw the row from.
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const row = () =>
      result.current.navigation.find((thread) => thread.threadId === String(threadId));
    expect(row()?.pinned).toBeUndefined();

    await act(async () => {
      expect(await result.current.setThreadPin(threadId, true)).toEqual({
        status: "ok",
        version: 6,
        pinned: true,
        wasPinned: false,
      });
    });
    expect(execute).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.text.pin,
      threadId,
      expectedVersion: 5,
      pinned: true,
    });
    expect(row()?.pinned).toBe(true);

    await act(async () => {
      expect(await result.current.archiveThread(threadId)).toEqual({ status: "ok" });
    });
    expect(execute).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.text.changeLifecycle,
      threadId,
      expectedVersion: 5,
      lifecycle: "archived",
    });
    expect(row()).toBeUndefined();
    expect(result.current.navigation.map((thread) => thread.threadId)).toEqual([
      String(otherThreadId),
    ]);
  });

  it("keeps a read thread read through its own pin, which moves its place in the journal", async () => {
    const readCursorStore = createFolderlessThreadReadCursorStore({
      getItem: () => null,
      setItem: () => undefined,
    });
    const listed = bootstrap().threads[0];
    if (listed === undefined) throw new Error("The fixture lists no thread.");
    // Where the host's journal stands for the thread: 7 as first seen, 8 once
    // the pin is journaled. Nothing was said in the thread in between.
    let position = 7;
    const navigation = vi.fn(async () =>
      decodeFolderlessThreadNavigation({
        threads: bootstrap().threads.map((thread) => ({
          id: thread.id,
          title: thread.title,
          providerInstanceId: thread.providerInstanceId,
          updatedAt: thread.updatedAt,
          lastSequence: String(thread.id) === String(threadId) ? position : 7,
          followUpOpen: false,
          ...(String(thread.id) === String(threadId) && position === 8 ? { pinned: true } : {}),
        })),
      }),
    );
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation,
      thread: vi.fn(async () =>
        decodeFolderlessThreadView({
          ...threadView(position),
          thread:
            position === 8 ? { ...listed, pinned: true, version: listed.version + 1 } : listed,
        }),
      ),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn<FolderlessThreadClient["execute"]>(async () => {
        position = 8;
        return decodeFolderlessThreadCommandResult({
          kind: "thread-updated",
          thread: { ...listed, pinned: true, version: listed.version + 1 },
        });
      }),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({ client, readCursorStore, navigationRefreshMs: 10 }),
    );
    const row = () =>
      result.current.navigation.find((thread) => thread.threadId === String(threadId));
    await waitFor(() => expect(row()?.unread).toBe(false));

    await act(async () => {
      expect(await result.current.setThreadPin(threadId, true)).toMatchObject({ status: "ok" });
    });
    // The list has since read the pin's position from the host, and the row
    // is pinned and still read.
    const reads = navigation.mock.calls.length;
    await waitFor(() => expect(navigation.mock.calls.length).toBeGreaterThan(reads + 1));
    expect(row()).toMatchObject({ pinned: true, unread: false });
    expect(readCursorStore.isUnread(threadId, 8)).toBe(false);
  });

  it("keeps a read thread read through two commands sent one after the other, as Undo sends them", async () => {
    const readCursorStore = createFolderlessThreadReadCursorStore({
      getItem: () => null,
      setItem: () => undefined,
    });
    const listed = bootstrap().threads[0];
    if (listed === undefined) throw new Error("The fixture lists no thread.");
    // 7 as first seen and read; each command is one more record.
    let position = 7;
    let held = listed;
    const navigation = vi.fn(async () =>
      decodeFolderlessThreadNavigation({
        threads: bootstrap().threads.map((thread) => ({
          id: thread.id,
          title: thread.title,
          providerInstanceId: thread.providerInstanceId,
          updatedAt: thread.updatedAt,
          lastSequence: String(thread.id) === String(threadId) ? position : 7,
          followUpOpen: false,
          ...(String(thread.id) === String(threadId) && held.pinned === true
            ? { pinned: true }
            : {}),
        })),
      }),
    );
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation,
      thread: vi.fn(async () =>
        decodeFolderlessThreadView({ ...threadView(position), thread: held }),
      ),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn<FolderlessThreadClient["execute"]>(async (command) => {
        position += 1;
        const answer = decodeFolderlessThreadCommandResult({
          kind: "thread-updated",
          thread: {
            ...held,
            version: held.version + 1,
            ...(command.kind === THREAD_COMMAND.text.pin ? { pinned: true } : {}),
          },
        });
        if (answer.kind === "thread-updated") held = answer.thread;
        return answer;
      }),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({ client, readCursorStore, navigationRefreshMs: 10 }),
    );
    const row = () =>
      result.current.navigation.find((thread) => thread.threadId === String(threadId));
    await waitFor(() => expect(row()?.unread).toBe(false));

    // One closure sends both, so no render falls between them.
    const controller = result.current;
    await act(async () => {
      expect(await controller.reopenThread(threadId)).toMatchObject({ status: "ok" });
      expect(await controller.setThreadPin(threadId, true)).toMatchObject({ status: "ok" });
    });
    const reads = navigation.mock.calls.length;
    await waitFor(() => expect(navigation.mock.calls.length).toBeGreaterThan(reads + 1));
    expect(row()).toMatchObject({ pinned: true, unread: false });
    expect(readCursorStore.isUnread(threadId, 9)).toBe(false);
  });

  it("keeps a read thread read through its Archive and the Restore sent right after it, as Undo sends them", async () => {
    const readCursorStore = createFolderlessThreadReadCursorStore({
      getItem: () => null,
      setItem: () => undefined,
    });
    const listed = bootstrap().threads[0];
    if (listed === undefined) throw new Error("The fixture lists no thread.");
    // 7 as first seen and read; Archive and Restore are one record each.
    let position = 7;
    let held = listed;
    const listedNow = () =>
      bootstrap().threads.filter(
        (thread) => held.lifecycle === "active" || String(thread.id) !== String(threadId),
      );
    const navigation = vi.fn(async () =>
      decodeFolderlessThreadNavigation({
        threads: listedNow().map((thread) => ({
          id: thread.id,
          title: thread.title,
          providerInstanceId: thread.providerInstanceId,
          updatedAt: thread.updatedAt,
          lastSequence: String(thread.id) === String(threadId) ? position : 7,
          followUpOpen: false,
        })),
      }),
    );
    const execute = vi.fn<FolderlessThreadClient["execute"]>(async (command) => {
      position += 1;
      const answer = decodeFolderlessThreadCommandResult({
        kind: "thread-updated",
        thread: {
          ...held,
          version: held.version + 1,
          ...(command.kind === THREAD_COMMAND.text.changeLifecycle
            ? { lifecycle: command.lifecycle }
            : {}),
        },
      });
      if (answer.kind === "thread-updated") held = answer.thread;
      return answer;
    });
    const client = createMockClient({
      bootstrap: vi.fn(async () => ({ ...bootstrap(), threads: listedNow() })),
      navigation,
      thread: vi.fn(async () =>
        decodeFolderlessThreadView({ ...threadView(position), thread: held }),
      ),
      subscribe: vi.fn(async function* () {}),
      execute,
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({ client, readCursorStore, navigationRefreshMs: 10 }),
    );
    const row = () =>
      result.current.navigation.find((thread) => thread.threadId === String(threadId));
    await waitFor(() => expect(row()?.unread).toBe(false));

    // One closure sends both, so no render falls between them.
    const controller = result.current;
    await act(async () => {
      expect(await controller.archiveThread(threadId)).toEqual({ status: "ok" });
      expect(await controller.restoreThread(threadId)).toEqual({ status: "ok" });
    });
    expect(execute.mock.calls.map(([command]) => command)).toEqual([
      expect.objectContaining({ lifecycle: "archived", expectedVersion: listed.version }),
      expect.objectContaining({ lifecycle: "active", expectedVersion: listed.version + 1 }),
    ]);
    const reads = navigation.mock.calls.length;
    await waitFor(() => expect(navigation.mock.calls.length).toBeGreaterThan(reads + 1));
    expect(row()).toMatchObject({ unread: false });
    expect(readCursorStore.isUnread(threadId, 9)).toBe(false);
  });

  it("restores a thread the list never held, and says the host's refusal", async () => {
    const listed = bootstrap().threads[0];
    if (listed === undefined) throw new Error("The fixture lists no thread.");
    const archived = { ...listed, lifecycle: "archived" as const, version: 4 };
    const execute = vi.fn<FolderlessThreadClient["execute"]>(async () => {
      throw new FolderlessThreadClientFailure({
        category: "invalid",
        message: "This thread is not archived.",
      });
    });
    const client = createMockClient({
      bootstrap: vi.fn(async () => ({ ...bootstrap(), threads: bootstrap().threads.slice(1) })),
      thread: vi.fn(async () => decodeFolderlessThreadView({ ...threadView(3), thread: archived })),
      subscribe: vi.fn(async function* () {}),
      execute,
    });
    const { result } = renderHook(() => useFolderlessThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      expect(await result.current.restoreThread(threadId)).toEqual({
        status: "refused",
        message: "This thread is not archived.",
      });
    });
    expect(execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.text.changeLifecycle,
      threadId,
      expectedVersion: 4,
      lifecycle: "active",
    });

    execute.mockImplementationOnce(async () =>
      decodeFolderlessThreadCommandResult({
        kind: "thread-updated",
        thread: { ...archived, lifecycle: "active", version: 5 },
      }),
    );
    await act(async () => {
      expect(await result.current.restoreThread(threadId)).toEqual({ status: "ok" });
    });
    expect(result.current.navigation.map((thread) => thread.threadId)).toContain(String(threadId));
  });

  it("reads only its own pin: a reply that reaches the thread right after it stays unread", async () => {
    const readCursorStore = createFolderlessThreadReadCursorStore({
      getItem: () => null,
      setItem: () => undefined,
    });
    const listed = bootstrap().threads[0];
    if (listed === undefined) throw new Error("The fixture lists no thread.");
    // 7 as first seen and read; the pin is journaled at 8 and a reply's first
    // record at 9, before this window reads the thread again.
    let position = 7;
    const navigation = vi.fn(async () =>
      decodeFolderlessThreadNavigation({
        threads: bootstrap().threads.map((thread) => ({
          id: thread.id,
          title: thread.title,
          providerInstanceId: thread.providerInstanceId,
          updatedAt: thread.updatedAt,
          lastSequence: String(thread.id) === String(threadId) ? position : 7,
          followUpOpen: false,
          ...(String(thread.id) === String(threadId) && position > 7 ? { pinned: true } : {}),
        })),
      }),
    );
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation,
      thread: vi.fn(async () =>
        decodeFolderlessThreadView({
          ...threadView(position),
          thread:
            position === 9 ? { ...listed, pinned: true, version: listed.version + 2 } : listed,
        }),
      ),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn<FolderlessThreadClient["execute"]>(async () => {
        position = 9;
        return decodeFolderlessThreadCommandResult({
          kind: "thread-updated",
          thread: { ...listed, pinned: true, version: listed.version + 1 },
        });
      }),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({ client, readCursorStore, navigationRefreshMs: 10 }),
    );
    const row = () =>
      result.current.navigation.find((thread) => thread.threadId === String(threadId));
    await waitFor(() => expect(row()?.unread).toBe(false));

    await act(async () => {
      expect(await result.current.setThreadPin(threadId, true)).toMatchObject({ status: "ok" });
    });
    await waitFor(() => expect(row()).toMatchObject({ pinned: true, unread: true }));
    expect(readCursorStore.isUnread(threadId, 9)).toBe(true);
  });

  it("completes, snoozes, wakes, and reopens a thread with the version the host holds now", async () => {
    const execute = vi.fn(async (_command: { readonly kind: string }) => {
      const current = bootstrap().threads[0]!;
      return {
        kind: "thread-updated",
        thread: { ...current, version: current.version + 1 },
      } as never;
    });
    // Another window moved the thread on: the host's copy is at version 5
    // while this window's bootstrap still lists version 1.
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () =>
        decodeFolderlessThreadView({
          ...threadView(1),
          thread: { ...bootstrap().threads[0]!, version: 5 },
        }),
      ),
      subscribe: vi.fn(async function* () {}),
      execute,
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.completeThread(threadId);
    });
    expect(execute).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.text.complete,
      threadId,
      expectedVersion: 5,
    });
    await act(async () => {
      await result.current.snoozeThread(threadId, "2026-09-08T09:00:00.000Z");
      await result.current.wakeThread(threadId);
      await result.current.reopenThread(threadId);
    });
    expect(execute.mock.calls.map(([command]) => command.kind)).toEqual([
      THREAD_COMMAND.text.complete,
      THREAD_COMMAND.text.snooze,
      THREAD_COMMAND.text.wake,
      THREAD_COMMAND.text.reopen,
    ]);
    expect(execute.mock.calls[1]?.[0]).toMatchObject({ until: "2026-09-08T09:00:00.000Z" });
  });

  it("marks an Undo of a Settle from the thread the host holds now, and sends it plain without the host's record", async () => {
    const settledAt = "2026-09-07T10:30:00.000Z";
    // This window's list still holds the copy from before the Settle; the
    // host's copy, read just before the reopen, decides.
    let held: Record<string, unknown> = {
      ...bootstrap().threads[0]!,
      updatedAt: settledAt,
      completedAt: settledAt,
      settledFrom: { at: settledAt, activityAt: now },
      version: 2,
    };
    const execute = vi.fn(
      async (_command: { readonly kind: string }) =>
        ({ kind: "thread-updated", thread: bootstrap().threads[0]! }) as never,
    );
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => decodeFolderlessThreadView({ ...threadView(1), thread: held })),
      subscribe: vi.fn(async function* () {}),
      execute,
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.reopenThread(threadId, { undoesSettle: true });
    });
    expect(execute).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.text.reopen,
      threadId,
      expectedVersion: 2,
      undoesSettle: true,
    });

    // A host that predates the mark recorded nothing, and would refuse the field.
    const { settledFrom: _settledFrom, ...unrecorded } = held;
    held = unrecorded;
    await act(async () => {
      await result.current.reopenThread(threadId, { undoesSettle: true });
    });
    expect(execute).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.text.reopen,
      threadId,
      expectedVersion: 2,
    });
  });

  it("answers a refused snooze with the host's reason without disturbing the open thread", async () => {
    const execute = vi.fn(async () => {
      throw new FolderlessThreadClientFailure({
        category: "invalid",
        message: "This thread is waiting on you.",
      });
    });
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute,
    });
    // Research is open; the row being snoozed is Planning, which is not.
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: otherThreadId,
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let outcome: Awaited<ReturnType<typeof result.current.snoozeThread>> | undefined;
    await act(async () => {
      outcome = await result.current.snoozeThread(threadId, "2026-09-08T09:00:00.000Z");
    });

    expect(outcome).toEqual({
      status: "refused",
      message: "This thread is waiting on you.",
    });
    expect(result.current.errorMessage).toBeUndefined();
  });

  it("sends a thread that is not open its next turn with the version the host holds", async () => {
    const execute = vi.fn(async (_command: { readonly kind: string }) => {
      const current = bootstrap().threads[0]!;
      return { kind: "thread-updated", thread: { ...current, version: 6 } } as never;
    });
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () =>
        decodeFolderlessThreadView({
          ...threadView(1),
          thread: { ...bootstrap().threads[0]!, version: 5 },
        }),
      ),
      subscribe: vi.fn(async function* () {}),
      execute,
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: otherThreadId,
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let outcome: Awaited<ReturnType<typeof result.current.sendBackTurn>> | undefined;
    await act(async () => {
      outcome = await result.current.sendBackTurn(threadId, "tighten the summary");
    });

    expect(outcome).toEqual({ status: "ok" });
    expect(execute).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId,
      expectedVersion: 5,
      prompt: "tighten the summary",
    });
  });

  it("subscribes after the authoritative snapshot cursor and refetches on stream gaps", async () => {
    let snapshotSequence = 1;
    const subscribe = vi
      .fn()
      .mockImplementationOnce(async function* () {
        snapshotSequence = 3;
        yield frame(3);
      })
      .mockImplementation(async function* () {});
    const thread = vi.fn(async () => threadView(snapshotSequence));
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread,
      subscribe,
      execute: vi.fn(),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(3));
    expect(subscribe).toHaveBeenCalledWith(threadId, 1, expect.any(AbortSignal));
    expect(thread.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(result.current.activeView?.turns).toEqual([]);
  });

  it("continues a clean replay that advanced the cursor without an idle wait or snapshot", async () => {
    const subscribe = vi
      .fn()
      .mockImplementationOnce(async function* () {
        yield decodeFolderlessThreadEventFrame({
          threadId,
          sequence: 4,
          event: {
            kind: "compaction-settled",
            threadId,
            compaction: {
              status: "failed",
              compactionId: "00000000-0000-4000-8000-0000000008c1",
              executor: {
                kind: "host",
                providerInstanceId: bootstrap().threads[0]!.providerInstanceId,
                modelId: bootstrap().threads[0]!.modelId,
              },
              reason: "summary-failed",
              sessionMayHaveChanged: false,
              failedAt: now,
            },
          },
        });
      })
      .mockImplementation(async function* (_threadId, _cursor, signal: AbortSignal) {
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      });
    const thread = vi.fn(async () => threadView(1));
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread,
      subscribe,
    });
    const { unmount } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        reconnectDelayMs: 60_000,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2));
    expect(subscribe).toHaveBeenLastCalledWith(threadId, 4, expect.any(AbortSignal));
    expect(thread).toHaveBeenCalledOnce();
    unmount();
  });

  it("reconnects after a finite clean replay so later frames are observed", async () => {
    let snapshotSequence = 1;
    const subscribe = vi
      .fn()
      .mockImplementationOnce(async function* () {})
      .mockImplementationOnce(async function* (_threadId, _cursor, signal: AbortSignal) {
        snapshotSequence = 2;
        yield frame(2);
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      });
    const thread = vi.fn(async () => threadView(snapshotSequence));
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread,
      subscribe,
    });
    const { result, unmount } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        reconnectDelayMs: 0,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(2));
    expect(subscribe).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("keeps catching up after a failed snapshot instead of freezing the thread", async () => {
    const subscribe = vi
      .fn()
      .mockImplementationOnce(async function* () {
        throw new Error("Event stream dropped.");
      })
      .mockImplementation(async function* (_threadId, _cursor, signal: AbortSignal) {
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      });
    const thread = vi
      .fn()
      .mockResolvedValueOnce(threadView(1))
      .mockRejectedValueOnce(new Error("The thread service is unavailable."))
      .mockResolvedValue(threadView(5));
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread,
      subscribe,
    });
    const { result, unmount } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        reconnectDelayMs: 0,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(5));
    expect(result.current.status).toBe("ready");
    expect(thread.mock.calls.length).toBeGreaterThanOrEqual(3);
    unmount();
  });

  it("does not refetch an unchanged thread after a finite empty replay", async () => {
    const client = createMockClient({
      bootstrap: vi.fn(async () =>
        decodeFolderlessThreadBootstrap({ ...bootstrap(), threads: [] }),
      ),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
    });
    const { result, unmount } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        reconnectDelayMs: 60_000,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(threadId));
    await waitFor(() => expect(client.subscribe).toHaveBeenCalledOnce());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(client.thread).toHaveBeenCalledOnce();
    unmount();
  });

  it("aborts the previous stream when the active thread changes", async () => {
    const subscribe = vi.fn(async function* (_threadId, _afterSequence, signal: AbortSignal) {
      if (signal.aborted) return;
      yield* [];
    });
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe,
    });
    const { rerender } = renderHook(
      ({ activeThreadId }) =>
        useFolderlessThreadController({
          activeThreadId,
          client,
          serverUrl: "http://127.0.0.1",
          windowCapability: capability,
        }),
      { initialProps: { activeThreadId: threadId } },
    );

    await waitFor(() => expect(subscribe).toHaveBeenCalledTimes(1));
    const firstSignal = subscribe.mock.calls[0]![2] as AbortSignal;
    rerender({ activeThreadId: otherThreadId });
    await waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2));
    expect(firstSignal.aborted).toBe(true);
  });

  it("clears the previous view while a newly selected thread is loading", async () => {
    const pendingOther = deferred<FolderlessThreadView>();
    const client = createMockClient({
      bootstrap: vi.fn(async () =>
        decodeFolderlessThreadBootstrap({ ...bootstrap(), threads: [bootstrap().threads[0]!] }),
      ),
      thread: vi.fn(async (requestedThreadId) =>
        String(requestedThreadId) === String(threadId) ? threadView(1) : pendingOther.promise,
      ),
      subscribe: vi.fn(async function* (_threadId, _cursor, signal: AbortSignal) {
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      }),
    });
    const { result, rerender } = renderHook(
      ({ activeThreadId }) =>
        useFolderlessThreadController({
          activeThreadId,
          client,
          serverUrl: "http://127.0.0.1",
          windowCapability: capability,
        }),
      { initialProps: { activeThreadId: threadId } },
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(threadId));

    rerender({ activeThreadId: otherThreadId });
    expect(result.current.activeView).toBeUndefined();
    expect(await result.current.sendTurn("must not reach the old thread")).toBe(false);
    pendingOther.resolve(
      decodeFolderlessThreadView({ ...threadView(1), thread: bootstrap().threads[1]! }),
    );
  });

  it("does not reactivate an old thread or erase a newer draft when a send resolves late", async () => {
    const pendingExecute = deferred<Awaited<ReturnType<FolderlessThreadClient["execute"]>>>();
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async (requestedThreadId) =>
        decodeFolderlessThreadView({
          ...threadView(1),
          thread:
            String(requestedThreadId) === String(threadId)
              ? bootstrap().threads[0]!
              : bootstrap().threads[1]!,
        }),
      ),
      subscribe: vi.fn(async function* (_threadId, _cursor, signal: AbortSignal) {
        yield* [];
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      }),
      execute: vi.fn(() => pendingExecute.promise),
    });
    const { result, rerender } = renderHook(
      ({ activeThreadId }) =>
        useFolderlessThreadController({
          activeThreadId,
          client,
          serverUrl: "http://127.0.0.1",
          windowCapability: capability,
        }),
      { initialProps: { activeThreadId: threadId } },
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(threadId));

    let send!: Promise<boolean>;
    act(() => {
      send = result.current.sendTurn("original draft");
    });
    rerender({ activeThreadId: otherThreadId });
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(otherThreadId));
    act(() => result.current.setPendingDraft("newer draft"));
    pendingExecute.resolve(
      decodeFolderlessThreadCommandResult({
        kind: "turn-created",
        turn: {
          id: "00000000-0000-4000-8000-000000000901",
          threadId,
          sequence: 1,
          userMessageRef: {
            contentId: "00000000-0000-4000-8000-000000000902",
            digest: "a".repeat(64),
            byteLength: 1,
          },
          attachmentIds: [],
          attempts: [],
          createdAt: now,
        },
      }),
    );
    await act(async () => expect(await send).toBe(true));

    expect(result.current.activeView?.thread.id).toBe(otherThreadId);
    expect(result.current.pendingDraft).toBe("newer draft");
  });

  it("does not reactivate an old thread when its attachment upload resolves late", async () => {
    const pendingUpload = deferred<Awaited<ReturnType<FolderlessThreadClient["upload"]>>>();
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async (requestedThreadId) =>
        decodeFolderlessThreadView({
          ...threadView(1),
          thread:
            String(requestedThreadId) === String(threadId)
              ? bootstrap().threads[0]!
              : bootstrap().threads[1]!,
        }),
      ),
      subscribe: vi.fn(async function* (_threadId, _cursor, signal: AbortSignal) {
        yield* [];
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      }),
      upload: vi.fn(() => pendingUpload.promise),
      discard: vi.fn(),
    });
    const { result, rerender } = renderHook(
      ({ activeThreadId }) =>
        useFolderlessThreadController({
          activeThreadId,
          client,
          serverUrl: "http://127.0.0.1",
          windowCapability: capability,
        }),
      { initialProps: { activeThreadId: threadId } },
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(threadId));

    let upload!: Promise<Awaited<ReturnType<FolderlessThreadClient["upload"]>>>;
    act(() => {
      upload = result.current.upload({
        threadId,
        attachmentId: "00000000-0000-4000-8000-000000000904" as never,
        displayName: "diagram.png",
        mediaType: "image/png",
        bytes: new Uint8Array([1]),
      });
    });
    rerender({ activeThreadId: otherThreadId });
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(otherThreadId));
    pendingUpload.resolve({
      id: "00000000-0000-4000-8000-000000000904" as never,
      threadId,
      displayName: "diagram.png",
      mediaType: "image/png",
      byteLength: 1,
      digest: "a".repeat(64) as never,
      status: "finalized",
      createdAt: now as never,
    });
    await act(async () => void (await upload));

    expect(result.current.activeView?.thread.id).toBe(otherThreadId);
  });

  it("awaits the active-thread refresh before resolving an attachment upload", async () => {
    const refreshed = deferred<FolderlessThreadView>();
    const threadRead = vi.fn<FolderlessThreadClient["thread"]>().mockResolvedValue(threadView(1));
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: threadRead,
      subscribe: vi.fn(async function* (_threadId, _cursor, signal: AbortSignal) {
        yield* [];
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      }),
      upload: vi.fn(async (input) => ({
        id: input.attachmentId,
        threadId: input.threadId,
        displayName: input.displayName,
        mediaType: input.mediaType,
        byteLength: input.bytes.byteLength,
        digest: "a".repeat(64) as never,
        status: "finalized" as const,
        createdAt: now as never,
      })),
      discard: vi.fn(),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(threadId));
    threadRead.mockClear();
    threadRead.mockImplementationOnce(() => refreshed.promise).mockResolvedValue(threadView(2));

    let settled = false;
    const upload = result.current
      .upload({
        threadId,
        attachmentId: "00000000-0000-4000-8000-000000000906" as never,
        displayName: "diagram.png",
        mediaType: "image/png",
        bytes: new Uint8Array([1]),
      })
      .finally(() => {
        settled = true;
      });
    await waitFor(() => expect(threadRead.mock.calls.length).toBeGreaterThanOrEqual(1));
    expect(settled).toBe(false);
    refreshed.resolve(
      decodeFolderlessThreadView({
        ...threadView(2),
        thread: { ...threadView(2).thread, version: 2 },
      }),
    );
    await act(async () => void (await upload));
    expect(result.current.activeView?.thread.version).toBe(2);
  });

  it("does not surface a late old-thread send failure on the newly active thread", async () => {
    const pendingExecute = deferred<Awaited<ReturnType<FolderlessThreadClient["execute"]>>>();
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async (requestedThreadId) =>
        decodeFolderlessThreadView({
          ...threadView(1),
          thread:
            String(requestedThreadId) === String(threadId)
              ? bootstrap().threads[0]!
              : bootstrap().threads[1]!,
        }),
      ),
      subscribe: vi.fn(async function* (_threadId, _cursor, signal: AbortSignal) {
        yield* [];
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      }),
      execute: vi.fn(() => pendingExecute.promise),
    });
    const { result, rerender } = renderHook(
      ({ activeThreadId }) =>
        useFolderlessThreadController({
          activeThreadId,
          client,
          serverUrl: "http://127.0.0.1",
          windowCapability: capability,
        }),
      { initialProps: { activeThreadId: threadId } },
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(threadId));

    let send!: Promise<boolean>;
    act(() => {
      send = result.current.sendTurn("old thread request");
    });
    rerender({ activeThreadId: otherThreadId });
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(otherThreadId));
    pendingExecute.reject(new Error("old thread failed"));
    await act(async () => expect(await send).toBe(false));

    expect(result.current.errorMessage).toBeUndefined();
    expect(result.current.activeView?.thread.id).toBe(otherThreadId);
  });

  it("does not surface a late old-thread upload failure on the newly active thread", async () => {
    const pendingUpload = deferred<Awaited<ReturnType<FolderlessThreadClient["upload"]>>>();
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async (requestedThreadId) =>
        decodeFolderlessThreadView({
          ...threadView(1),
          thread:
            String(requestedThreadId) === String(threadId)
              ? bootstrap().threads[0]!
              : bootstrap().threads[1]!,
        }),
      ),
      subscribe: vi.fn(async function* (_threadId, _cursor, signal: AbortSignal) {
        yield* [];
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      }),
      upload: vi.fn(() => pendingUpload.promise),
      discard: vi.fn(),
    });
    const { result, rerender } = renderHook(
      ({ activeThreadId }) =>
        useFolderlessThreadController({
          activeThreadId,
          client,
          serverUrl: "http://127.0.0.1",
          windowCapability: capability,
        }),
      { initialProps: { activeThreadId: threadId } },
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(threadId));

    let upload!: Promise<Awaited<ReturnType<FolderlessThreadClient["upload"]>>>;
    act(() => {
      upload = result.current.upload({
        threadId,
        attachmentId: "00000000-0000-4000-8000-000000000905" as never,
        displayName: "diagram.png",
        mediaType: "image/png",
        bytes: new Uint8Array([1]),
      });
    });
    rerender({ activeThreadId: otherThreadId });
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(otherThreadId));
    pendingUpload.reject(new Error("old upload failed"));
    await act(async () => expect(upload).rejects.toThrow("old upload failed"));

    expect(result.current.errorMessage).toBeUndefined();
    expect(result.current.activeView?.thread.id).toBe(otherThreadId);
  });

  it("records a sent quote's source against the host's accepted turn identity", async () => {
    const accepted = "90000000-0000-4000-8000-000000000001";
    const scope = `thread.text:${threadId}`;
    const quote = { source: "a subagent result", text: "Accepted excerpt", comment: "" };
    const draft = appendComposerQuote("   Send this", quote, {
      threadId: scope,
      result: { label: quote.source, threadId: scope, row: "first-delivery", block: "0" },
    });
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn().mockResolvedValue({ kind: "turn-created", turn: { id: accepted } }),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({ activeThreadId: threadId, client }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.setPendingDraft(draft));
    const onQuoteSend = observeResultQuoteSend(scope, draft);
    if (onQuoteSend === undefined) throw new Error("The draft quote should have a send receipt.");
    await act(async () =>
      expect(
        await result.current.sendTurn(draft.trim(), [], [], [], [], [], undefined, {
          composerDraft: "consume",
          onQuoteSend,
        }),
      ).toBe(true),
    );
    expect(
      sentResultQuotes(scope, accepted, draft.trim()).map((place) => place.source.row),
    ).toEqual(["first-delivery"]);
    expect(sentResultQuotes(scope, "different-turn", draft.trim())).toEqual([]);
  });

  it("clears the composer as soon as send starts and restores the text if send fails", async () => {
    const pendingExecute = deferred<Awaited<ReturnType<FolderlessThreadClient["execute"]>>>();
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(() => pendingExecute.promise),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => {
      result.current.setPendingDraft("hva er klokken?");
    });
    let send!: Promise<boolean>;
    act(() => {
      send = result.current.sendTurn("hva er klokken?");
    });
    expect(result.current.pendingDraft).toBe("");

    pendingExecute.reject(new Error("transport failed"));
    await act(async () => expect(await send).toBe(false));
    expect(result.current.pendingDraft).toBe("hva er klokken?");
  });

  it("reuses a submission identity when retrying the same draft after an unknown send outcome", async () => {
    const pendingExecute = deferred<Awaited<ReturnType<FolderlessThreadClient["execute"]>>>();
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(() => pendingExecute.promise),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      const send = result.current.sendTurn("retry me");
      pendingExecute.reject(new Error("response lost after admission"));
      expect(await send).toBe(false);
    });
    const firstCommand = vi.mocked(client.execute).mock.calls[0]?.[0] as {
      readonly submissionId?: string;
    };

    vi.mocked(client.execute).mockResolvedValue({
      kind: "turn-created",
      turn: { id: "90000000-0000-4000-8000-000000000001" },
    } as never);
    await act(async () => {
      expect(await result.current.sendTurn("retry me")).toBe(true);
    });
    const secondCommand = vi.mocked(client.execute).mock.calls[1]?.[0] as {
      readonly submissionId?: string;
    };

    expect(firstCommand.submissionId).toBeDefined();
    expect(secondCommand.submissionId).toBe(firstCommand.submissionId);
  });

  it("mints a new submission identity when a retry's attachments change but the text does not", async () => {
    // The identity used to key off thread + text alone, so a retry that
    // swapped attachments while resending the same wording reused the prior
    // submissionId. The server reconciles by submissionId plus matching
    // body text, so it returned the ORIGINAL turn and the changed
    // attachments were silently dropped.
    const pendingExecute = deferred<Awaited<ReturnType<FolderlessThreadClient["execute"]>>>();
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(() => pendingExecute.promise),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      const send = result.current.sendTurn("retry me", [
        "00000000-0000-4000-8000-000000000910" as never,
      ]);
      pendingExecute.reject(new Error("response lost after admission"));
      expect(await send).toBe(false);
    });
    const firstCommand = vi.mocked(client.execute).mock.calls[0]?.[0] as {
      readonly submissionId?: string;
    };

    vi.mocked(client.execute).mockResolvedValue({
      kind: "turn-created",
      turn: { id: "90000000-0000-4000-8000-000000000001" },
    } as never);
    await act(async () => {
      expect(
        await result.current.sendTurn("retry me", [
          "00000000-0000-4000-8000-000000000911" as never,
        ]),
      ).toBe(true);
    });
    const secondCommand = vi.mocked(client.execute).mock.calls[1]?.[0] as {
      readonly submissionId?: string;
    };

    expect(firstCommand.submissionId).toBeDefined();
    expect(secondCommand.submissionId).not.toBe(firstCommand.submissionId);
  });

  it("keeps an explicit clear while a send is still pending", async () => {
    const pendingExecute = deferred<Awaited<ReturnType<FolderlessThreadClient["execute"]>>>();
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(() => pendingExecute.promise),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => {
      result.current.setPendingDraft("hva er klokken?");
    });
    let send!: Promise<boolean>;
    act(() => {
      send = result.current.sendTurn("hva er klokken?");
    });
    act(() => {
      result.current.setPendingDraft("replacement");
      result.current.setPendingDraft("");
    });

    pendingExecute.reject(new Error("transport failed"));
    await act(async () => expect(await send).toBe(false));
    expect(result.current.pendingDraft).toBe("");
  });

  it.each(["accepted", "refused", "accepted with newer edits"] as const)(
    "keeps a restored draft durable until a send is %s",
    async (outcome) => {
      const store = createComposerThreadDraftStore(memoryDraftStorage());
      const pendingExecute = deferred<Awaited<ReturnType<FolderlessThreadClient["execute"]>>>();
      const client = createMockClient({
        bootstrap: vi.fn(async () => bootstrap()),
        thread: vi.fn(async () => threadView(1)),
        subscribe: vi.fn(async function* () {}),
        execute: vi.fn(() => pendingExecute.promise),
      });
      const { result } = renderHook(() =>
        useFolderlessThreadController({ activeThreadId: threadId, client, draftStore: store }),
      );
      const draft = "Keep this draft until acceptance";
      await waitFor(() => expect(result.current.activeView?.thread.id).toBe(threadId));
      act(() => result.current.setPendingDraft(draft));
      let send: Promise<boolean> | undefined;
      act(() => {
        send = result.current.sendTurn(draft, [], [], [], [], [], undefined, {
          composerDraft: "consume-on-acceptance",
        });
      });
      expect(store.read("chat", threadId)?.text).toBe(draft);
      if (outcome === "accepted with newer edits") {
        act(() => result.current.setPendingDraft("Newer edits"));
      }
      if (outcome === "refused") pendingExecute.reject(new Error("No response from host"));
      else {
        pendingExecute.resolve({
          kind: "turn-created",
          turn: { id: "90000000-0000-4000-8000-000000000001" },
        } as never);
      }
      await act(async () => expect(await send).toBe(outcome !== "refused"));
      expect(store.read("chat", threadId)?.text).toBe(
        outcome === "accepted" ? undefined : outcome === "refused" ? draft : "Newer edits",
      );
    },
  );

  it("keeps the dropped-context warning when a failed send restores the draft", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    const pendingExecute = deferred<Awaited<ReturnType<FolderlessThreadClient["execute"]>>>();
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(() => pendingExecute.promise),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        draftStore: store,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => {
      result.current.setPendingDraft("retry with attachments");
      result.current.markDraftStagedDropped();
    });
    expect(result.current.draftStagedDropped).toBe(true);
    let send!: Promise<boolean>;
    act(() => {
      send = result.current.sendTurn("retry with attachments");
    });

    pendingExecute.reject(new Error("transport failed"));
    await act(async () => expect(await send).toBe(false));
    expect(result.current.pendingDraft).toBe("retry with attachments");
    expect(result.current.draftStagedDropped).toBe(true);
  });

  it("leaves the person's unsent draft alone for a turn the composer did not write", async () => {
    const execute = vi
      .fn()
      .mockRejectedValueOnce(new Error("transport failed"))
      .mockResolvedValueOnce({
        kind: "turn-created",
        turn: {
          id: "00000000-0000-4000-8000-000000000911",
          threadId,
          sequence: 1,
          userMessageRef: {
            contentId: "00000000-0000-4000-8000-000000000912",
            digest: "a".repeat(64),
            byteLength: 1,
          },
          attachmentIds: [],
          attempts: [],
          createdAt: now,
        },
      });
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute,
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.setPendingDraft("half a reply"));

    // A refused background turn must not put its own text in the composer…
    await act(async () => {
      await result.current.sendTurn("Fill in the artifact", [], [], [], [], [], undefined, {
        composerDraft: "keep",
      });
    });
    expect(result.current.pendingDraft).toBe("half a reply");
    // …and an accepted one must not clear what the person was writing.
    await act(async () => {
      await result.current.sendTurn("Fill in the artifact", [], [], [], [], [], undefined, {
        composerDraft: "keep",
      });
    });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(result.current.pendingDraft).toBe("half a reply");
  });

  it("keeps the refused draft and carries the explicit updated-tools choice on the next send", async () => {
    const attachmentId = "00000000-0000-4000-8000-000000000906" as never;
    const execute = vi
      .fn()
      .mockRejectedValueOnce(
        new FolderlessThreadClientFailure({
          category: "tools-changed",
          message: "Choose updated tools",
        }),
      )
      .mockResolvedValueOnce({
        kind: "turn-created",
        turn: {
          id: "00000000-0000-4000-8000-000000000901",
          threadId,
          sequence: 1,
          userMessageRef: {
            contentId: "00000000-0000-4000-8000-000000000902",
            digest: "a".repeat(64),
            byteLength: 1,
          },
          attachmentIds: [],
          attempts: [],
          createdAt: now,
        },
      });
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute,
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      await result.current.sendTurn("draft stays");
    });
    expect(result.current.pendingDraft).toBe("draft stays");
    expect(result.current.toolCatalogHandoffRequired).toBe(true);
    await act(async () => {
      await result.current.sendTurn(
        "draft stays",
        [attachmentId],
        [],
        [],
        [
          {
            kind: "plugin",
            extensionId: "30000000-0000-4000-8000-000000000001" as never,
            packageId: "31000000-0000-4000-8000-000000000001" as never,
            componentId: "instructions" as never,
            packageVersion: "1.2.3" as never,
            packageDigest: `sha256:${"a".repeat(64)}` as never,
            catalogEpoch: `sha256:${"c".repeat(64)}` as never,
            origin: { kind: "draft", reference: "draft-1" },
          },
        ],
        [],
        undefined,
        { composerDraft: "consume" },
        [],
        true,
      );
    });
    expect(result.current.pendingDraft).toBe("");
    expect(result.current.toolCatalogHandoffRequired).toBe(false);
    expect(execute).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.text.sendTurn,
      toolCatalogHandoff: true,
      threadId,
      expectedVersion: threadView(1).thread.version,
      prompt: "draft stays",
      submissionId: expect.any(String),
      attachmentIds: [attachmentId],
      extensionSelections: [
        {
          kind: "plugin",
          extensionId: "30000000-0000-4000-8000-000000000001",
          packageId: "31000000-0000-4000-8000-000000000001",
          componentId: "instructions",
          packageVersion: "1.2.3",
          packageDigest: `sha256:${"a".repeat(64)}`,
          catalogEpoch: `sha256:${"c".repeat(64)}`,
          origin: { kind: "draft", reference: "draft-1" },
        },
      ],
    });
  });

  it("returns the authoritative command result for exact new-thread navigation", async () => {
    const created = { kind: "thread-created" as const, thread: bootstrap().threads[1]! };
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(async () => created),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    let commandResult;
    await act(async () => {
      commandResult = await result.current.execute({
        kind: THREAD_COMMAND.text.create,
        title: "New chat",
        hostId: "local" as never,
      });
    });
    expect(commandResult).toEqual(created);
  });

  it("reloads the thread list when branching the active thread mints a new one", async () => {
    const branch = { kind: "thread-created" as const, thread: bootstrap().threads[1]! };
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(async () => branch),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(client.bootstrap).toHaveBeenCalledTimes(1);
    let commandResult;
    await act(async () => {
      commandResult = await result.current.execute({
        kind: THREAD_COMMAND.text.branch,
        threadId,
        expectedVersion: 1 as never,
        turnId: "00000000-0000-4000-8000-000000000899" as never,
        title: "Planning (branch)",
      });
    });

    expect(commandResult).toEqual(branch);
    // The branch is not the command's target thread, so reactivating the
    // target alone cannot surface it; the thread list must reload too.
    await waitFor(() => expect(client.bootstrap).toHaveBeenCalledTimes(2));
  });

  it("updates Chat defaults only through the authoritative settings command result", async () => {
    const current = bootstrap();
    const updated = decodeFolderlessThreadBootstrap({
      ...current,
      settings: {
        ...current.settings,
        defaultResearchEnabled: true,
        defaultResearchRouting: "searxng",
        version: 2,
      },
    });
    const client = createMockClient({
      bootstrap: vi
        .fn()
        .mockResolvedValueOnce(current)
        .mockRejectedValue(new Error("reload failed")),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(async () => ({
        kind: "settings-updated" as const,
        settings: updated.settings,
      })),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.bootstrap).toEqual(current));

    const command = {
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: current.settings.version,
      defaultProviderInstanceId: current.settings.defaultProviderInstanceId,
      defaultModelId: current.settings.defaultModelId,
      defaultResearchEnabled: true,
      defaultResearchRouting: "searxng" as const,
      defaultPersonalityInstructions: current.settings.defaultPersonalityInstructions,
    };
    await act(async () => expect(await result.current.updateSettings(command)).toBe(true));

    expect(client.execute).toHaveBeenCalledWith(command);
    await waitFor(() => expect(result.current.bootstrap?.settings).toEqual(updated.settings));
    // The readiness read-back after the save fails here; the saved settings
    // stand and the window does not read as disconnected.
    await waitFor(() => expect(client.bootstrap).toHaveBeenCalledTimes(2));
    expect(result.current.bootstrap?.settings).toEqual(updated.settings);
    expect(result.current.status).toBe("ready");
  });

  it.each([true, false, undefined])(
    "applies host search readiness and only reloads when the save omits it (reported %s)",
    async (webSearchReady) => {
      const ready = webSearchReady ?? true;
      const current = decodeFolderlessThreadBootstrap({ ...bootstrap(), webSearchReady: !ready });
      const saved = decodeFolderlessThreadBootstrap({
        ...current,
        settings: {
          ...current.settings,
          searxngBaseUrl: "https://search.example.test",
          version: 2,
        },
        webSearchReady: ready,
      });
      const client = createMockClient({
        bootstrap: vi.fn().mockResolvedValueOnce(current).mockResolvedValue(saved),
        thread: vi.fn(async () => threadView(1)),
        subscribe: vi.fn(async function* () {}),
        execute: vi.fn(async () => ({
          kind: "settings-updated" as const,
          settings: saved.settings,
          ...(webSearchReady === undefined ? {} : { webSearchReady }),
        })),
      });
      const { result } = renderHook(() =>
        useFolderlessThreadController({
          client,
          serverUrl: "http://127.0.0.1",
          windowCapability: capability,
        }),
      );
      await waitFor(() => expect(result.current.bootstrap?.webSearchReady).toBe(!ready));

      await act(async () =>
        expect(
          await result.current.updateSettings({
            kind: THREAD_COMMAND.text.updateSettings,
            expectedVersion: current.settings.version,
            defaultProviderInstanceId: current.settings.defaultProviderInstanceId,
            defaultModelId: current.settings.defaultModelId,
            defaultResearchEnabled: current.settings.defaultResearchEnabled,
            defaultResearchRouting: current.settings.defaultResearchRouting,
            searxngBaseUrl: "https://search.example.test",
            defaultPersonalityInstructions: current.settings.defaultPersonalityInstructions,
          }),
        ).toBe(true),
      );

      await waitFor(() => expect(result.current.bootstrap?.webSearchReady).toBe(ready));
      expect(result.current.bootstrap?.settings).toEqual(saved.settings);
      expect(result.current.bootstrap?.threads).toBe(current.threads);
      expect(client.bootstrap).toHaveBeenCalledTimes(webSearchReady === undefined ? 2 : 1);
    },
  );

  it("does not let a second immediate defaults change race the first", async () => {
    const current = bootstrap();
    let version = current.settings.version as unknown as number;
    const seen: Array<{ modelId: string; expectedVersion: number }> = [];
    const client = createMockClient({
      bootstrap: vi.fn(async () => current),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(async (command) => {
        if (command.kind !== THREAD_COMMAND.text.updateSettings)
          throw new Error("unexpected command");
        const expected = command.expectedVersion as unknown as number;
        seen.push({ modelId: String(command.defaultModelId), expectedVersion: expected });
        if (expected !== version) throw new Error(`conflict: expected ${String(version)}`);
        version += 1;
        return {
          kind: "settings-updated" as const,
          settings: decodeFolderlessThreadBootstrap({
            ...current,
            settings: { ...current.settings, defaultModelId: command.defaultModelId, version },
          }).settings,
        };
      }),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.bootstrap).toEqual(current));

    const command = (modelId: string) => ({
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: current.settings.version,
      defaultProviderInstanceId: current.settings.defaultProviderInstanceId,
      defaultModelId: modelId as never,
      defaultResearchEnabled: current.settings.defaultResearchEnabled,
      defaultResearchRouting: current.settings.defaultResearchRouting,
      defaultPersonalityInstructions: current.settings.defaultPersonalityInstructions,
    });

    // Two picks before the first returns. Both are built from the same render,
    // so without a queue they claim the same version and the server rejects the
    // second — leaving whichever arrived first, not the model chosen last.
    await act(async () => {
      const first = result.current.updateSettings(command("model-b"));
      const second = result.current.updateSettings(command("model-c"));
      expect(await first).toBe(true);
      expect(await second).toBe(true);
    });

    expect(seen).toEqual([
      { modelId: "model-b", expectedVersion: 1 },
      { modelId: "model-c", expectedVersion: 2 },
    ]);
    await waitFor(() => expect(result.current.bootstrap?.settings.defaultModelId).toBe("model-c"));
  });

  it("stands down a queued defaults write once another window has won", async () => {
    const current = bootstrap();
    const elsewhere = decodeFolderlessThreadBootstrap({
      ...current,
      settings: {
        ...current.settings,
        defaultPersonalityInstructions: "Be blunt.",
        version: 2,
      },
    });
    const execute = vi.fn(async () => {
      throw new FolderlessThreadClientFailure({ category: "stale", message: "Settings changed." });
    });
    const client = createMockClient({
      bootstrap: vi.fn().mockResolvedValueOnce(current).mockResolvedValue(elsewhere),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute,
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.bootstrap).toEqual(current));

    const command = (modelId: string) => ({
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: current.settings.version,
      defaultProviderInstanceId: current.settings.defaultProviderInstanceId,
      defaultModelId: modelId as never,
      defaultResearchEnabled: current.settings.defaultResearchEnabled,
      defaultResearchRouting: current.settings.defaultResearchRouting,
      defaultPersonalityInstructions: current.settings.defaultPersonalityInstructions,
    });

    await act(async () => {
      const first = result.current.updateSettings(command("model-b"));
      const second = result.current.updateSettings(command("model-c"));
      expect(await first).toBe(false);
      expect(await second).toBe(false);
    });

    // The command carries the whole settings record. Re-stamping the second one
    // with the reloaded version would get it accepted, putting this window's
    // pre-conflict personality back over the one the other window just wrote.
    expect(execute).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(result.current.bootstrap?.settings.defaultPersonalityInstructions).toBe("Be blunt."),
    );
  });

  it("surfaces a stale Chat defaults conflict after loading authoritative values", async () => {
    const current = bootstrap();
    const updated = decodeFolderlessThreadBootstrap({
      ...current,
      settings: { ...current.settings, version: 2, defaultResearchEnabled: true },
    });
    const client = createMockClient({
      bootstrap: vi.fn().mockResolvedValueOnce(current).mockResolvedValue(updated),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(async () => {
        throw new FolderlessThreadClientFailure({
          category: "stale",
          message: "Settings changed.",
        });
      }),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.bootstrap).toEqual(current));

    await act(async () =>
      expect(
        await result.current.updateSettings({
          kind: THREAD_COMMAND.text.updateSettings,
          expectedVersion: current.settings.version,
          defaultProviderInstanceId: current.settings.defaultProviderInstanceId,
          defaultModelId: current.settings.defaultModelId,
          defaultResearchEnabled: true,
          defaultResearchRouting: current.settings.defaultResearchRouting,
          defaultPersonalityInstructions: current.settings.defaultPersonalityInstructions,
        }),
      ).toBe(false),
    );

    await waitFor(() => expect(result.current.bootstrap?.settings).toEqual(updated.settings));
    expect(result.current.settingsMessage).toMatch(
      /changed elsewhere.*review the updated values and save again/i,
    );
  });

  it("requires reconnect when stale Chat defaults cannot be reloaded", async () => {
    const current = bootstrap();
    const client = createMockClient({
      bootstrap: vi
        .fn()
        .mockResolvedValueOnce(current)
        .mockRejectedValueOnce(new Error("reload unavailable")),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(async () => {
        throw new FolderlessThreadClientFailure({
          category: "stale",
          message: "Settings changed.",
        });
      }),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.bootstrap).toEqual(current));

    await act(async () =>
      expect(
        await result.current.updateSettings({
          kind: THREAD_COMMAND.text.updateSettings,
          expectedVersion: current.settings.version,
          defaultProviderInstanceId: current.settings.defaultProviderInstanceId,
          defaultModelId: current.settings.defaultModelId,
          defaultResearchEnabled: true,
          defaultResearchRouting: current.settings.defaultResearchRouting,
          defaultPersonalityInstructions: current.settings.defaultPersonalityInstructions,
        }),
      ).toBe(false),
    );

    expect(result.current.bootstrap).toEqual(current);
    expect(result.current.status).toBe("disconnected");
    expect(result.current.settingsMessage).toMatch(/could not be reloaded.*reconnect/i);
    expect(result.current.settingsMessage).not.toMatch(/values were loaded/i);
  });

  it("rejects regressed and cross-thread frames without shadowing durable state", () => {
    expect(acceptFolderlessThreadEventFrame(frame(2), threadId, 1)).toBe(true);
    expect(acceptFolderlessThreadEventFrame(frame(1), threadId, 1)).toBe(false);
    expect(acceptFolderlessThreadEventFrame(frame(3), threadId, 1)).toBe(true);
    expect(acceptFolderlessThreadEventFrame(frame(1), threadId, 2)).toBe(false);
    expect(
      acceptFolderlessThreadEventFrame(
        { ...frame(2), sequence: Number.POSITIVE_INFINITY as never },
        threadId,
        1,
      ),
    ).toBe(false);
    expect(acceptFolderlessThreadEventFrame(frame(2, otherThreadId), threadId, 1)).toBe(false);
  });

  it("restores Chat text and caret after leaving the thread", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async (requested) =>
        String(requested) === String(threadId)
          ? threadView(1)
          : decodeFolderlessThreadView({
              ...threadView(1),
              thread: bootstrap().threads[1]!,
            }),
      ),
      subscribe: vi.fn(async function* () {}),
    });
    const { result, rerender } = renderHook(
      ({ activeThreadId }) =>
        useFolderlessThreadController({
          activeThreadId,
          client,
          draftStore: store,
          reconnectDelayMs: 60_000,
          serverUrl: "http://127.0.0.1",
          windowCapability: capability,
        }),
      { initialProps: { activeThreadId: threadId } },
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(threadId));
    act(() => result.current.setPendingDraft("half-written plan", 4));

    rerender({ activeThreadId: otherThreadId });
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(otherThreadId));
    expect(result.current.pendingDraft).toBe("");

    rerender({ activeThreadId: threadId });
    await waitFor(() => expect(result.current.pendingDraft).toBe("half-written plan"));
    expect(result.current.pendingDraftCaret).toBe(4);
  });

  it("restores a folderless draft after the controller remounts", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
    });
    const first = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(first.result.current.status).toBe("ready"));
    act(() => first.result.current.setPendingDraft("survives restart", 3));
    first.unmount();

    const second = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(second.result.current.pendingDraft).toBe("survives restart"));
    expect(second.result.current.pendingDraftCaret).toBe(3);
    second.unmount();
  });

  it("does not restore a folderless draft after a successful send", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(async () => ({
        kind: "turn-created" as const,
        turn: {
          id: "00000000-0000-4000-8000-000000000901",
          threadId,
          sequence: 1,
          userMessageRef: {
            contentId: "00000000-0000-4000-8000-000000000902",
            digest: "a".repeat(64),
            byteLength: 1,
          },
          attachmentIds: [],
          attempts: [],
          createdAt: now,
        },
      })) as never,
    });
    const { result, unmount } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.setPendingDraft("send this"));
    await act(async () => {
      await result.current.sendTurn("send this");
    });
    expect(result.current.pendingDraft).toBe("");
    unmount();

    const remounted = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    expect(remounted.result.current.pendingDraft).toBe("");
    remounted.unmount();
  });

  it("removes a folderless draft and first-send recovery when the thread is deleted", async () => {
    const purge = vi.spyOn(stashStorage, "removePurgedComposerDrafts").mockResolvedValue(undefined);
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(async () => ({
        kind: "deleted" as const,
        threadId,
        deletedAt: now,
      })) as never,
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.setPendingDraft("do not keep"));
    await act(async () => {
      await result.current.execute({
        kind: THREAD_COMMAND.text.delete,
        threadId,
        expectedVersion: threadView(1).thread.version,
      });
    });
    expect(result.current.pendingDraft).toBe("");
    expect(store.read("chat", String(threadId))).toBeUndefined();
    await waitFor(() => expect(purge).toHaveBeenCalledWith("local", [{ mode: "chat", threadId }]));
    purge.mockRestore();
  });

  it("purges a folderless draft when bootstrap no longer lists the thread", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    store.write("chat", String(threadId), {
      text: "do not keep",
      caretIndex: 0,
      stagedDropped: false,
    });
    const empty = { ...bootstrap(), threads: [] };
    const client = createMockClient({
      bootstrap: vi.fn(async () => empty),
      thread: vi.fn(async () => threadView(1)),
      subscribe: vi.fn(async function* () {}),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(store.read("chat", String(threadId))).toBeUndefined();
  });
});

function memoryDraftStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

function createMockClient(
  overrides: Partial<FolderlessThreadClient> &
    Pick<FolderlessThreadClient, "bootstrap" | "thread" | "subscribe">,
): FolderlessThreadClient {
  return {
    // A host from before thread windows unless a test gives it the window read.
    threadWindow: vi.fn(async () => {
      throw new FolderlessThreadClientFailure(
        { category: "unsupported", message: "Not found." },
        404,
      );
    }),
    search: vi.fn(async () => []),
    searchTranscript: vi.fn(async () => ({ query: "", hits: [], truncated: false })),
    navigation: vi.fn(async () => ({ threads: [] })),
    execute: vi.fn(async () => ({
      kind: "thread-updated" as const,
      thread: bootstrap().threads[0]!,
    })),
    upload: vi.fn(),
    discard: vi.fn(),
    attachment: vi.fn(),
    attachmentThumbnail: vi.fn(),
    ...overrides,
  };
}

describe("useFolderlessThreadController model changes", () => {
  it("publishes the confirmed model before its change finishes while the snapshot refresh is pending", async () => {
    const initial = threadView(1);
    const updated = decodeFolderlessThreadView({
      ...initial,
      thread: { ...initial.thread, modelId: "model-b", version: 2 },
    });
    const refresh = deferred<FolderlessThreadView>();
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: vi.fn().mockResolvedValueOnce(initial).mockReturnValue(refresh.promise),
      subscribe: vi.fn(async function* () {}),
      execute: vi.fn(async () => ({ kind: "thread-updated" as const, thread: updated.thread })),
    });
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
        activeThreadId: threadId,
        navigationRefreshMs: 0,
      }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.modelId).toBe("model-a"));
    await act(async () => {
      await result.current.execute({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId,
        expectedVersion: initial.thread.version,
        providerInstanceId: updated.thread.providerInstanceId,
        modelId: updated.thread.modelId,
      });
    });
    expect(result.current.activeView?.thread.modelId).toBe("model-b");
    expect(result.current.activeView?.thread.version).toBe(2);
    await act(async () => refresh.resolve(updated));
  });
});

describe("useFolderlessThreadController streaming", () => {
  it("grows a streaming reply from its frame without re-reading the thread", async () => {
    const turnId = "00000000-0000-4000-8000-000000000901";
    const body = (contentId: string, text: string) => ({
      contentId,
      role: "assistant" as const,
      body: text,
      digest: "b".repeat(64),
      byteLength: text.length,
    });
    const reference = (content: ReturnType<typeof body>) => ({
      contentId: content.contentId,
      digest: content.digest,
      byteLength: content.byteLength,
    });
    const prompt = body("00000000-0000-4000-8000-000000000902", "?");
    const hello = body("00000000-0000-4000-8000-000000000911", "Hello");
    const world = body("00000000-0000-4000-8000-000000000912", ", world");
    const attempt = (responses: ReadonlyArray<ReturnType<typeof body>>) => ({
      id: "00000000-0000-4000-8000-000000000903",
      turnId,
      threadId,
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      providerSessionId: "00000000-0000-4000-8000-000000000904",
      modelId: "model-a",
      contextManifestId: "00000000-0000-4000-8000-000000000905",
      outcome: "streaming" as const,
      responseRefs: responses.map(reference),
      citationIds: [],
      createdAt: now,
      updatedAt: now,
    });
    const snapshot = decodeFolderlessThreadView({
      ...threadView(1),
      turns: [
        {
          id: turnId,
          threadId,
          sequence: 1,
          userMessageRef: reference(prompt),
          attachmentIds: [],
          attempts: [attempt([hello])],
          createdAt: now,
        },
      ],
      contents: [prompt, hello],
    });
    const thread = vi.fn(async () => snapshot);
    const subscribe = vi
      .fn()
      .mockImplementationOnce(async function* () {
        yield decodeFolderlessThreadEventFrame({
          threadId,
          sequence: 2,
          event: { kind: "attempt-updated", attempt: attempt([hello, world]) },
          contents: [world],
        });
      })
      .mockImplementation(async function* (_threadId, _cursor, signal: AbortSignal) {
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
        yield* [];
      });
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread,
      subscribe,
    });
    const { result, unmount } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        reconnectDelayMs: 0,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );

    await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(2));
    expect(result.current.activeView?.contents.map((content) => content.body)).toEqual([
      "?",
      "Hello",
      ", world",
    ]);
    expect(result.current.activeView?.turns[0]?.attempts[0]?.responseRefs).toHaveLength(2);
    expect(thread).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("keeps a reply already streamed past a refresh that answers late, and still shows the message steered into the turn", async () => {
    const turnId = "00000000-0000-4000-8000-000000000921";
    const body = (contentId: string, role: "user" | "assistant", text: string) => ({
      contentId,
      role,
      body: text,
      digest: "c".repeat(64),
      byteLength: text.length,
    });
    const reference = (content: ReturnType<typeof body>) => ({
      contentId: content.contentId,
      digest: content.digest,
      byteLength: content.byteLength,
    });
    const prompt = body("00000000-0000-4000-8000-000000000922", "user", "?");
    const hello = body("00000000-0000-4000-8000-000000000923", "assistant", "Hello");
    const world = body("00000000-0000-4000-8000-000000000924", "assistant", ", world");
    const attempt = (responses: ReadonlyArray<ReturnType<typeof body>>) => ({
      id: "00000000-0000-4000-8000-000000000925",
      turnId,
      threadId,
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      providerSessionId: "00000000-0000-4000-8000-000000000926",
      modelId: "model-a",
      contextManifestId: "00000000-0000-4000-8000-000000000927",
      outcome: "streaming" as const,
      responseRefs: responses.map(reference),
      citationIds: [],
      createdAt: now,
      updatedAt: now,
    });
    const turn = {
      id: turnId,
      threadId,
      sequence: 1,
      userMessageRef: reference(prompt),
      attachmentIds: [],
      attempts: [attempt([hello])],
      createdAt: now,
    };
    const snapshot = decodeFolderlessThreadView({
      ...threadView(1),
      turns: [turn],
      contents: [prompt, hello],
    });
    const steered = {
      messageId: "00000000-0000-4000-8000-000000000928",
      body: "Also check the tests.",
      steeredAt: now,
    };
    // Read before the second reply frame was journaled, after the steer was.
    const lateRead = decodeFolderlessThreadView({
      ...threadView(1),
      turns: [{ ...turn, steeredMessages: [steered] }],
      contents: [prompt, hello],
    });
    const refresh = deferred<FolderlessThreadView>();
    const thread = vi.fn().mockResolvedValueOnce(snapshot).mockReturnValue(refresh.promise);
    const subscribe = vi
      .fn()
      .mockImplementationOnce(async function* (_threadId, _cursor, signal: AbortSignal) {
        yield decodeFolderlessThreadEventFrame({
          threadId,
          sequence: 2,
          event: { kind: "attempt-updated", attempt: attempt([hello, world]) },
          contents: [world],
        });
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      })
      .mockImplementation(async function* (_threadId, _cursor, signal: AbortSignal) {
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
        yield* [];
      });
    const client = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread,
      subscribe,
    });
    const { result, unmount } = renderHook(() =>
      useFolderlessThreadController({
        activeThreadId: threadId,
        client,
        reconnectDelayMs: 0,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
      }),
    );
    await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(2));

    let refreshed: Promise<void> | undefined;
    act(() => {
      refreshed = result.current.refreshOpenThread();
    });
    await act(async () => {
      refresh.resolve(lateRead);
      await refreshed;
    });

    expect(result.current.activeView?.lastSequence).toBe(2);
    expect(result.current.activeView?.turns[0]?.attempts[0]?.responseRefs).toHaveLength(2);
    expect(result.current.activeView?.contents.map((content) => content.body)).toContain(", world");
    expect(result.current.activeView?.turns[0]?.steeredMessages).toEqual([steered]);
    unmount();
  });

  const firstFrames = ["attempt-updated", "attempt-response-appended"];
  it.each(firstFrames)("shows first words from %s immediately", async (kind) => {
    try {
      const turnId = "00000000-0000-4000-8000-000000000961";
      const attemptId = "00000000-0000-4000-8000-000000000963";
      const content = (index: number, text: string) => ({
        contentId: `00000000-0000-4000-8000-${String(970 + index).padStart(12, "0")}`,
        role: "assistant" as const,
        body: text,
        digest: "b".repeat(64),
        byteLength: text.length,
      });
      const reference = (item: ReturnType<typeof content>) => ({
        contentId: item.contentId,
        digest: item.digest,
        byteLength: item.byteLength,
      });
      const prompt = {
        contentId: "00000000-0000-4000-8000-000000000962",
        role: "user" as const,
        body: "?",
        digest: "a".repeat(64),
        byteLength: 1,
      };
      const snapshot = decodeFolderlessThreadView({
        ...threadView(1),
        turns: [
          {
            id: turnId,
            threadId,
            sequence: 1,
            userMessageRef: {
              contentId: prompt.contentId,
              digest: prompt.digest,
              byteLength: prompt.byteLength,
            },
            attachmentIds: [],
            attempts: [
              {
                id: attemptId,
                turnId,
                threadId,
                providerInstanceId: "10000000-0000-4000-8000-000000000001",
                providerSessionId: "00000000-0000-4000-8000-000000000964",
                modelId: "model-a",
                contextManifestId: "00000000-0000-4000-8000-000000000965",
                outcome: "streaming",
                responseRefs: [],
                citationIds: [],
                createdAt: now,
                updatedAt: now,
              },
            ],
            createdAt: now,
          },
        ],
        contents: [prompt],
      });
      const appended = (index: number, text: string) => {
        const delta = content(index, text);
        return decodeFolderlessThreadEventFrame({
          threadId,
          sequence: index + 1,
          event: {
            kind: "attempt-response-appended",
            threadId,
            turnId,
            attemptId,
            responseRef: reference(delta),
            updatedAt: now,
          },
          contents: [delta],
        });
      };
      const streamReady = deferred<void>();
      const sendFirst = deferred<void>();
      const firstSent = deferred<void>();
      const sendRest = deferred<void>();
      const restSent = deferred<void>();
      const afterPause = deferred<void>();
      const lastSent = deferred<void>();
      const holdOpen = deferred<void>();
      const subscribe = vi.fn(async function* (_threadId, _cursor, signal: AbortSignal) {
        signal.addEventListener(
          "abort",
          () => {
            sendFirst.resolve();
            sendRest.resolve();
            afterPause.resolve();
            holdOpen.resolve();
          },
          { once: true },
        );
        streamReady.resolve();
        await sendFirst.promise;
        const first = content(1, "First words");
        yield kind === "attempt-updated"
          ? decodeFolderlessThreadEventFrame({
              threadId,
              sequence: 2,
              event: {
                kind,
                attempt: { ...snapshot.turns[0]?.attempts[0], responseRefs: [reference(first)] },
              },
              contents: [first],
            })
          : appended(1, first.body);
        firstSent.resolve();
        await sendRest.promise;
        yield appended(2, " and");
        yield appended(3, " more");
        restSent.resolve();
        await afterPause.promise;
        yield appended(4, " after");
        yield appended(5, " a pause");
        lastSent.resolve();
        await holdOpen.promise;
      });
      const client = createMockClient({
        bootstrap: vi.fn(async () => bootstrap()),
        thread: vi.fn(async () => snapshot),
        subscribe,
      });
      const { result, unmount } = renderHook(() =>
        useFolderlessThreadController({
          activeThreadId: threadId,
          client,
          navigationRefreshMs: 0,
          reconnectDelayMs: 5_000,
          serverUrl: "http://127.0.0.1",
          windowCapability: capability,
        }),
      );
      const responseRefs = () => result.current.activeView?.turns[0]?.attempts[0]?.responseRefs;

      await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(1));
      await streamReady.promise;
      vi.useFakeTimers();

      await act(async () => {
        sendFirst.resolve();
        await firstSent.promise;
        for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
      });
      // No timer has run: the reply's first text did not wait for the beat.
      expect(responseRefs()).toHaveLength(1);
      expect(result.current.activeView?.lastSequence).toBe(2);

      await act(async () => {
        sendRest.resolve();
        await restSent.promise;
        for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
      });
      // What follows the first text still waits for the beat.
      expect(responseRefs()).toHaveLength(1);
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(responseRefs()).toHaveLength(3);
      // The host already spaced this burst. Keep it together without waiting
      // another 50 ms to publish it.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
        afterPause.resolve();
        await lastSent.promise;
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(responseRefs()).toHaveLength(5);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("batches streamed response deltas on a 50 ms beat and flushes pending deltas on stream exit", async () => {
    try {
      const turnId = "00000000-0000-4000-8000-000000000921";
      const attemptId = "00000000-0000-4000-8000-000000000923";
      const content = (index: number, text: string) => ({
        contentId: `00000000-0000-4000-8000-${String(930 + index).padStart(12, "0")}`,
        role: "assistant" as const,
        body: text,
        digest: "b".repeat(64),
        byteLength: text.length,
      });
      const reference = (item: ReturnType<typeof content>) => ({
        contentId: item.contentId,
        digest: item.digest,
        byteLength: item.byteLength,
      });
      const prompt = {
        contentId: "00000000-0000-4000-8000-000000000922",
        role: "user" as const,
        body: "?",
        digest: "a".repeat(64),
        byteLength: 1,
      };
      const initialChunk = content(0, "chunk-0");
      const snapshot = decodeFolderlessThreadView({
        ...threadView(1),
        turns: [
          {
            id: turnId,
            threadId,
            sequence: 1,
            userMessageRef: {
              contentId: prompt.contentId,
              digest: prompt.digest,
              byteLength: prompt.byteLength,
            },
            attachmentIds: [],
            attempts: [
              {
                id: attemptId,
                turnId,
                threadId,
                providerInstanceId: "10000000-0000-4000-8000-000000000001",
                providerSessionId: "00000000-0000-4000-8000-000000000924",
                modelId: "model-a",
                contextManifestId: "00000000-0000-4000-8000-000000000925",
                outcome: "streaming",
                responseRefs: [reference(initialChunk)],
                citationIds: [],
                createdAt: now,
                updatedAt: now,
              },
            ],
            createdAt: now,
          },
        ],
        contents: [prompt, initialChunk],
      });
      const streamReady = deferred<void>();
      const startBatch = deferred<void>();
      const batchDone = deferred<void>();
      const holdOpen = deferred<void>();
      const holdReconnect = deferred<void>();
      const subscribe = vi
        .fn()
        .mockImplementationOnce(async function* (_threadId, _cursor, signal: AbortSignal) {
          signal.addEventListener(
            "abort",
            () => {
              startBatch.resolve();
              holdOpen.resolve();
            },
            { once: true },
          );
          streamReady.resolve();
          await startBatch.promise;
          for (let index = 1; index <= 20; index += 1) {
            const delta = content(index, `-${index}`);
            yield decodeFolderlessThreadEventFrame({
              threadId,
              sequence: index + 1,
              event: {
                kind: "attempt-response-appended",
                threadId,
                turnId,
                attemptId,
                responseRef: reference(delta),
                updatedAt: now,
              },
              contents: [delta],
            });
          }
          batchDone.resolve();
          await holdOpen.promise;
          const tailDelta = content(21, "-tail");
          yield decodeFolderlessThreadEventFrame({
            threadId,
            sequence: 22,
            event: {
              kind: "attempt-response-appended",
              threadId,
              turnId,
              attemptId,
              responseRef: reference(tailDelta),
              updatedAt: now,
            },
            contents: [tailDelta],
          });
        })
        .mockImplementation(async function* (_threadId, _cursor, signal: AbortSignal) {
          signal.addEventListener("abort", () => holdReconnect.resolve(), { once: true });
          await holdReconnect.promise;
        });
      const client = createMockClient({
        bootstrap: vi.fn(async () => bootstrap()),
        thread: vi.fn(async () => snapshot),
        subscribe,
      });

      const observedViews: Array<FolderlessThreadView | undefined> = [];
      const { result, unmount } = renderHook(() => {
        const controller = useFolderlessThreadController({
          activeThreadId: threadId,
          client,
          navigationRefreshMs: 0,
          reconnectDelayMs: 5_000,
          serverUrl: "http://127.0.0.1",
          windowCapability: capability,
        });
        if (observedViews.at(-1) !== controller.activeView) {
          observedViews.push(controller.activeView);
        }
        return controller;
      });

      await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(1));
      await streamReady.promise;
      vi.useFakeTimers();

      const commitsBeforeBatch = observedViews.length;
      startBatch.resolve();
      await batchDone.promise;
      await act(async () => {
        for (let tick = 0; tick < 30; tick += 1) await Promise.resolve();
      });
      // Before the 50 ms beat fires, deltas stay buffered on activeViewRef without re-rendering.
      expect(observedViews.length - commitsBeforeBatch).toBe(0);
      expect(result.current.activeView?.lastSequence).toBe(1);

      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(result.current.activeView?.lastSequence).toBe(21);
      expect(result.current.activeView?.turns[0]?.attempts[0]?.responseRefs).toHaveLength(21);
      expect(observedViews.length - commitsBeforeBatch).toBe(1);

      // A trailing delta followed immediately by stream exit flushes without waiting 50 ms.
      await act(async () => {
        holdOpen.resolve();
        for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
      });
      expect(result.current.activeView?.lastSequence).toBe(22);
      expect(result.current.activeView?.turns[0]?.attempts[0]?.responseRefs).toHaveLength(22);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores stale stream teardown flushes after switching threads so a new stream beat is preserved", async () => {
    try {
      const turnTwoId = "00000000-0000-4000-8000-000000000952";
      const attemptTwoId = "00000000-0000-4000-8000-000000000953";
      const content = (suffix: number, text: string) => ({
        contentId: `00000000-0000-4000-8000-${String(960 + suffix).padStart(12, "0")}`,
        role: "assistant" as const,
        body: text,
        digest: "c".repeat(64),
        byteLength: text.length,
      });
      const prompt = {
        contentId: "00000000-0000-4000-8000-000000000954",
        role: "user" as const,
        body: "?",
        digest: "a".repeat(64),
        byteLength: 1,
      };
      const initialTwo = content(0, "initial");
      const threadOneView = decodeFolderlessThreadView({ ...threadView(1), turns: [] });
      const threadTwoView = decodeFolderlessThreadView({
        ...threadView(1),
        thread: bootstrap().threads[1]!,
        turns: [
          {
            id: turnTwoId,
            threadId: otherThreadId,
            sequence: 1,
            userMessageRef: {
              contentId: prompt.contentId,
              digest: prompt.digest,
              byteLength: prompt.byteLength,
            },
            attachmentIds: [],
            attempts: [
              {
                id: attemptTwoId,
                turnId: turnTwoId,
                threadId: otherThreadId,
                providerInstanceId: "10000000-0000-4000-8000-000000000001",
                providerSessionId: "00000000-0000-4000-8000-000000000955",
                modelId: "model-a",
                contextManifestId: "00000000-0000-4000-8000-000000000956",
                outcome: "streaming",
                responseRefs: [
                  {
                    contentId: initialTwo.contentId,
                    digest: initialTwo.digest,
                    byteLength: initialTwo.byteLength,
                  },
                ],
                citationIds: [],
                createdAt: now,
                updatedAt: now,
              },
            ],
            createdAt: now,
          },
        ],
        contents: [prompt, initialTwo],
      });

      const oldStreamReady = deferred<void>();
      const releaseOldTeardown = deferred<void>();
      const newStreamReady = deferred<void>();
      const sendNewDelta = deferred<void>();
      const holdNewStream = deferred<void>();
      const subscribe = vi.fn(async function* (
        tid: ThreadId,
        _cursor: number,
        signal: AbortSignal,
      ) {
        if (String(tid) === String(threadId)) {
          oldStreamReady.resolve();
          await releaseOldTeardown.promise;
          return;
        }
        signal.addEventListener("abort", () => holdNewStream.resolve(), { once: true });
        newStreamReady.resolve();
        await sendNewDelta.promise;
        const delta = content(1, "-new-stream");
        yield decodeFolderlessThreadEventFrame({
          threadId: otherThreadId,
          sequence: 2,
          event: {
            kind: "attempt-response-appended",
            threadId: otherThreadId,
            turnId: turnTwoId,
            attemptId: attemptTwoId,
            responseRef: {
              contentId: delta.contentId,
              digest: delta.digest,
              byteLength: delta.byteLength,
            },
            updatedAt: now,
          },
          contents: [delta],
        });
        await holdNewStream.promise;
      });

      const client = createMockClient({
        bootstrap: vi.fn(async () => bootstrap()),
        thread: vi.fn(async (id) =>
          String(id) === String(threadId) ? threadOneView : threadTwoView,
        ),
        subscribe,
      });

      const { result, rerender, unmount } = renderHook(
        ({ activeId }: { readonly activeId: ThreadId }) =>
          useFolderlessThreadController({
            activeThreadId: activeId,
            client,
            navigationRefreshMs: 0,
            reconnectDelayMs: 5_000,
            serverUrl: "http://127.0.0.1",
            windowCapability: capability,
          }),
        { initialProps: { activeId: threadId } },
      );

      await waitFor(() => expect(result.current.activeView?.thread.id).toBe(threadId));
      await oldStreamReady.promise;

      vi.useFakeTimers();
      rerender({ activeId: otherThreadId });
      await act(async () => {
        for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
      });
      await newStreamReady.promise;
      expect(result.current.activeView?.thread.id).toBe(otherThreadId);

      // Schedule a reply beat on the new thread, then let the aborted old stream exit teardown run.
      sendNewDelta.resolve();
      await act(async () => {
        for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
      });
      expect(result.current.activeView?.lastSequence).toBe(1);

      releaseOldTeardown.resolve();
      await act(async () => {
        for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
      });
      expect(result.current.activeView?.lastSequence).toBe(1);

      // The 50 ms beat for the new thread must still fire and publish sequence 2.
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(result.current.activeView?.lastSequence).toBe(2);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("useFolderlessThreadController thread windows", () => {
  const turnIdAt = (index: number) =>
    `00000000-0000-4000-8000-${String(100_000 + index).padStart(12, "0")}`;
  const contentIdAt = (index: number) =>
    `00000000-0000-4000-9000-${String(100_000 + index).padStart(12, "0")}`;

  function exchange(index: number, supersedes?: number) {
    const body = `Message ${String(index)}`;
    return {
      turn: {
        id: turnIdAt(index),
        threadId,
        sequence: index + 1,
        userMessageRef: { contentId: contentIdAt(index), digest: "a".repeat(64), byteLength: 9 },
        attachmentIds: [],
        attempts: [],
        ...(supersedes === undefined ? {} : { supersedes: turnIdAt(supersedes) }),
        createdAt: now,
      },
      content: {
        contentId: contentIdAt(index),
        role: "user" as const,
        body,
        digest: "a".repeat(64),
        byteLength: body.length,
      },
    };
  }

  /**
   * A host that pages the active turns the way the window route does: the
   * newest `limit`, or the page before, after, or ending with a named turn.
   */
  function windowHost(count: number) {
    let active = Array.from({ length: count }, (_, index) => exchange(index));
    let superseded = 0;
    const view = (slice: typeof active) =>
      decodeFolderlessThreadView({
        ...threadView(10),
        turns: slice.map((entry) => entry.turn),
        contents: slice.map((entry) => entry.content),
      });
    const threadWindow = vi.fn(
      async (
        _threadId: ThreadId,
        request: Parameters<FolderlessThreadClient["threadWindow"]>[1],
      ): Promise<Awaited<ReturnType<FolderlessThreadClient["threadWindow"]>>> => {
        const ids = active.map((entry) => entry.turn.id);
        const anchorId = request.before ?? request.after ?? request.through;
        const at = anchorId === undefined ? -1 : ids.indexOf(String(anchorId));
        if (anchorId !== undefined && at === -1) {
          throw new FolderlessThreadClientFailure({ category: "stale", message: "Gone." });
        }
        let start: number;
        let end: number;
        if (request.after !== undefined) {
          start = at + 1;
          end = Math.min(active.length, start + request.limit);
        } else {
          end =
            request.before !== undefined
              ? at
              : request.through !== undefined
                ? at + 1
                : active.length;
          start = Math.max(0, end - request.limit);
        }
        return {
          version: 1,
          view: view(active.slice(start, end)),
          hasEarlier: start > 0,
          hasLater: end < active.length,
          supersededTurnCount: superseded,
        };
      },
    );
    return {
      threadWindow,
      thread: vi.fn(async () => view(active)),
      /** A rewind to just before the turn at `index`: it and everything after it leave. */
      rewind(index: number) {
        superseded += active.length - index;
        active = active.slice(0, index);
      },
      /**
       * An edit of the turn at `index`, as a journal written before Chat dropped
       * editing holds one: it and everything after it leave the conversation.
       */
      edit(index: number) {
        superseded += active.length - index;
        active = [...active.slice(0, index), exchange(count + superseded, index)];
      },
    };
  }

  function renderWindowed(
    host: ReturnType<typeof windowHost>,
    client?: Partial<FolderlessThreadClient>,
  ) {
    const mock = createMockClient({
      bootstrap: vi.fn(async () => bootstrap()),
      thread: host.thread,
      threadWindow: host.threadWindow,
      subscribe: vi.fn(async function* () {}),
      ...client,
    });
    return {
      client: mock,
      ...renderHook(() =>
        useFolderlessThreadController({
          client: mock,
          serverUrl: "http://127.0.0.1",
          windowCapability: capability,
          activeThreadId: threadId,
          navigationRefreshMs: 0,
        }),
      ),
    };
  }

  const indexes = (view: FolderlessThreadView | undefined) =>
    (view?.turns ?? []).map((turn) => Number(String(turn.id).slice(-6)) - 100_000);

  it("opens a long text thread on its newest turns without the whole-thread read", async () => {
    const host = windowHost(100);
    const { result } = renderWindowed(host);

    await waitFor(() => expect(indexes(result.current.activeView)).toHaveLength(30));
    expect(indexes(result.current.activeView)[0]).toBe(70);
    expect(result.current.transcriptWindow).toMatchObject({
      windowed: true,
      hasEarlier: true,
      offerEarlier: true,
    });
    expect(host.threadWindow).toHaveBeenCalledWith(threadId, { limit: 30 });
    expect(host.thread).not.toHaveBeenCalled();
  });

  it("marks the cached Chat page only until the first new read lands", async () => {
    const host = windowHost(100);
    const first = renderWindowed(host);
    await waitFor(() => expect(indexes(first.result.current.activeView)).toHaveLength(30));
    first.unmount();
    const next = deferred<Awaited<ReturnType<typeof host.threadWindow>>>();
    host.threadWindow.mockReturnValueOnce(next.promise);
    const { result } = renderHook(() =>
      useFolderlessThreadController({
        client: first.client,
        serverUrl: "http://127.0.0.1",
        windowCapability: capability,
        activeThreadId: threadId,
        navigationRefreshMs: 0,
      }),
    );
    expect(indexes(result.current.activeView)).toHaveLength(30);
    expect(result.current.transcriptWindow?.awaitingRefresh).toBe(true);
    await act(async () => next.resolve(await host.threadWindow(threadId, { limit: 30 })));
    expect(result.current.transcriptWindow?.awaitingRefresh).toBeUndefined();
  });

  it("adds the previous page above the loaded turns until none are left", async () => {
    const host = windowHost(45);
    const { result } = renderWindowed(host);
    await waitFor(() => expect(indexes(result.current.activeView)[0]).toBe(15));

    await act(async () => result.current.loadEarlier());

    expect(indexes(result.current.activeView)).toEqual(Array.from({ length: 45 }, (_, i) => i));
    expect(result.current.transcriptWindow).toMatchObject({
      hasEarlier: false,
      offerEarlier: true,
      earlier: "idle",
    });
  });

  it("drops the turns a rewind removed when the newest window is read again", async () => {
    const host = windowHost(45);
    const execute = vi.fn(async () => {
      host.rewind(40);
      return decodeFolderlessThreadCommandResult({
        kind: "thread-updated",
        thread: bootstrap().threads[0]!,
      });
    });
    const { result } = renderWindowed(host, { execute });
    await waitFor(() => expect(indexes(result.current.activeView)[0]).toBe(15));
    await act(async () => result.current.loadEarlier());

    await act(async () => {
      await result.current.execute({
        kind: THREAD_COMMAND.text.rewind,
        threadId,
        expectedVersion: result.current.activeView!.thread.version,
        turnId: turnIdAt(40) as never,
      });
    });

    await waitFor(() => expect(result.current.transcriptWindow?.supersededTurnCount).toBe(5));
    // The earlier pages stay and the removed turns go.
    expect(indexes(result.current.activeView)).toEqual(Array.from({ length: 40 }, (_, i) => i));
  });

  it("starts again from the newest page when the page it walked back from is gone", async () => {
    const host = windowHost(45);
    const { result } = renderWindowed(host);
    await waitFor(() => expect(indexes(result.current.activeView)[0]).toBe(15));
    host.edit(10);

    await act(async () => result.current.loadEarlier());

    // The view keeps a transcript: the newest page, with nothing marked failed.
    expect(indexes(result.current.activeView)).toEqual([
      ...Array.from({ length: 10 }, (_, i) => i).slice(-29),
      80,
    ]);
    expect(result.current.transcriptWindow).toMatchObject({ earlier: "idle", hasEarlier: false });
    expect(result.current.errorMessage).toBeUndefined();
  });

  it("opens a search hit on an unloaded turn by reading the page that holds it", async () => {
    const host = windowHost(100);
    const { result } = renderWindowed(host);
    await waitFor(() => expect(indexes(result.current.activeView)[0]).toBe(70));

    await act(async () => result.current.revealTurn(turnIdAt(5) as never));

    expect(host.threadWindow).toHaveBeenCalledWith(threadId, {
      limit: 30,
      through: turnIdAt(5),
    });
    const detached = result.current.transcriptWindow?.detached;
    expect(indexes(detached?.view)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(detached).toMatchObject({ hasEarlier: false, hasLater: true });
    // The newest turns stay what the rest of the thread reads.
    expect(indexes(result.current.activeView)[0]).toBe(70);

    const jumpedRun = result.current.transcriptWindow?.shownRun ?? 0;
    act(() => result.current.jumpToLatest());
    expect(result.current.transcriptWindow?.detached).toBeUndefined();
    // A different run is on screen, so the list starts over at the end.
    expect(result.current.transcriptWindow?.shownRun).toBe(jumpedRun + 1);
  });

  it("keeps the later of two jumps when the earlier one's page answers last", async () => {
    const host = windowHost(100);
    const held = deferred<void>();
    const threadWindow = vi.fn(
      async (id: ThreadId, request: Parameters<FolderlessThreadClient["threadWindow"]>[1]) => {
        if (request.through === turnIdAt(5)) await held.promise;
        return host.threadWindow(id, request);
      },
    );
    const { result } = renderWindowed(host, { threadWindow });
    await waitFor(() => expect(indexes(result.current.activeView)[0]).toBe(70));

    let first: Promise<boolean> | undefined;
    act(() => {
      first = result.current.revealTurn(turnIdAt(5) as never);
    });
    await act(async () => result.current.revealTurn(turnIdAt(40) as never));
    held.resolve();
    await act(async () => expect(await first).toBe(false));

    expect(indexes(result.current.transcriptWindow?.detached?.view).at(-1)).toBe(40);
  });

  it("drops a page read for an earlier jump once a later jump lands inside the run already shown", async () => {
    const host = windowHost(100);
    const held = deferred<void>();
    const threadWindow = vi.fn(
      async (id: ThreadId, request: Parameters<FolderlessThreadClient["threadWindow"]>[1]) => {
        if (request.through === turnIdAt(5)) await held.promise;
        return host.threadWindow(id, request);
      },
    );
    const { result } = renderWindowed(host, { threadWindow });
    await waitFor(() => expect(indexes(result.current.activeView)[0]).toBe(70));
    await act(async () => result.current.revealTurn(turnIdAt(40) as never));

    let earlier: Promise<boolean> | undefined;
    act(() => {
      earlier = result.current.revealTurn(turnIdAt(5) as never);
    });
    // Already in the run on screen, so no read; it is still the newest jump.
    await act(async () => result.current.revealTurn(turnIdAt(35) as never));
    held.resolve();
    await act(async () => expect(await earlier).toBe(false));

    expect(indexes(result.current.transcriptWindow?.detached?.view).at(-1)).toBe(40);
  });

  it("lets a jumped-to run go when an edit inside it lands, even after an earlier page was read", async () => {
    const host = windowHost(100);
    const execute = vi.fn(async () =>
      decodeFolderlessThreadCommandResult({
        kind: "thread-updated",
        thread: bootstrap().threads[0]!,
      }),
    );
    const { result } = renderWindowed(host, { execute });
    await waitFor(() => expect(indexes(result.current.activeView)[0]).toBe(70));
    await act(async () => result.current.revealTurn(turnIdAt(40) as never));
    expect(indexes(result.current.transcriptWindow?.detached?.view)).toHaveLength(30);

    // Turn 30 is revised: 30 to 99 leave the conversation.
    host.edit(30);
    // A page before the run still answers (turn 11 is active) and carries the new count.
    await act(async () => result.current.loadEarlier());
    await act(async () => {
      await result.current.execute({
        kind: THREAD_COMMAND.text.rename,
        threadId,
        expectedVersion: result.current.activeView!.thread.version,
        title: "Renamed",
      });
    });

    await waitFor(() => expect(result.current.transcriptWindow?.detached).toBeUndefined());
    expect(indexes(result.current.activeView)).not.toContain(35);
    expect(indexes(result.current.activeView).at(-1)).toBe(170);
  });

  it("joins the jumped-to run onto the newest turns once loading later pages reaches them", async () => {
    const host = windowHost(70);
    const { result } = renderWindowed(host);
    await waitFor(() => expect(indexes(result.current.activeView)[0]).toBe(40));
    await act(async () => result.current.revealTurn(turnIdAt(9) as never));
    expect(indexes(result.current.transcriptWindow?.detached?.view)).toHaveLength(10);
    const jumpedRun = result.current.transcriptWindow?.shownRun;

    await act(async () => result.current.loadLater());
    expect(indexes(result.current.transcriptWindow?.detached?.view)).toHaveLength(40);

    await act(async () => result.current.loadLater());

    expect(result.current.transcriptWindow?.detached).toBeUndefined();
    expect(indexes(result.current.activeView)).toEqual(Array.from({ length: 70 }, (_, i) => i));
    expect(result.current.transcriptWindow?.hasEarlier).toBe(false);
    // Still the run the reader jumped to, so the list keeps their place.
    expect(result.current.transcriptWindow?.shownRun).toBe(jumpedRun);
  });

  it("brings the reader back to the newest turns before sending", async () => {
    const host = windowHost(100);
    const { result } = renderWindowed(host);
    await waitFor(() => expect(indexes(result.current.activeView)[0]).toBe(70));
    await act(async () => result.current.revealTurn(turnIdAt(5) as never));
    expect(result.current.transcriptWindow?.detached).toBeDefined();

    await act(async () => {
      await result.current.sendTurn("Next question");
    });

    expect(result.current.transcriptWindow?.detached).toBeUndefined();
  });

  it("falls back to the whole-thread read when the host has no window route", async () => {
    const host = windowHost(40);
    const threadWindow = vi.fn(async () => {
      throw new FolderlessThreadClientFailure(
        { category: "unsupported", message: "Not found." },
        404,
      );
    });
    const { result } = renderWindowed(host, { threadWindow });

    await waitFor(() => expect(indexes(result.current.activeView)).toHaveLength(40));
    expect(result.current.transcriptWindow).toMatchObject({
      windowed: false,
      hasEarlier: false,
      offerEarlier: false,
    });
    expect(threadWindow).toHaveBeenCalledOnce();
  });
});

it("sends the exact edited return reference while preserving a newer reply appended during send preparation", async () => {
  const draftStore = createComposerThreadDraftStore();
  draftStore.clear("chat", threadId);
  const reference = decodeSideChatDraftReturnReference({
    sidecarThreadId: otherThreadId,
    sourceThreadId: threadId,
    sourceMode: "chat" as const,
    turnId: otherThreadId,
    attemptId: otherThreadId,
    answerDigest: "a".repeat(64),
  });
  const readCursorStore = createFolderlessThreadReadCursorStore();
  const client = createMockClient({
    bootstrap: vi.fn(async () => bootstrap()),
    thread: vi.fn(async () => threadView(0)),
    subscribe: vi.fn(async function* () {}),
    execute: vi.fn(async () => {
      throw new FolderlessThreadClientFailure(
        { category: "unavailable", message: "host unavailable" },
        503,
      );
    }),
  });
  const { result, unmount } = renderHook(() =>
    useFolderlessThreadController({
      activeThreadId: threadId,
      client,
      draftStore,
      readCursorStore,
    }),
  );
  await waitFor(() => expect(result.current.activeView?.thread.id).toBe(threadId));
  act(() =>
    draftStore.write("chat", threadId, {
      text: "Person edited returned excerpt",
      caretIndex: 4,
      stagedDropped: false,
      sideChatReturns: [reference],
    }),
  );
  const revision = result.current.draftRevision!;
  act(() =>
    draftStore.write("chat", threadId, {
      text: "Person edited returned excerpt\n\nNewer appended answer",
      caretIndex: 4,
      stagedDropped: false,
      sideChatReturns: [reference],
    }),
  );
  await act(async () => {
    await result.current.sendTurn(
      "Person edited returned excerpt",
      [],
      [],
      [],
      [],
      [],
      undefined,
      { composerDraft: "consume", draftRevision: revision },
      [reference],
    );
  });
  expect(client.execute).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: THREAD_COMMAND.text.sendTurn,
      prompt: "Person edited returned excerpt",
      sideChatReturns: [reference],
    }),
  );
  expect(draftStore.read("chat", threadId)).toMatchObject({
    text: "Person edited returned excerpt\n\nNewer appended answer",
    sideChatReturns: [reference],
    caretIndex: 4,
  });
  unmount();
  draftStore.clear("chat", threadId);
});
