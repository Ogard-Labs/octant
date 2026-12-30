import {
  decodeThreadWithFolderGrant,
  decodeFolderThreadBootstrap,
  decodeThreadId,
} from "@octant/contracts";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { sidebarThreadsWithWorkers } from "../checkout/coordinatorWorkerListing";
import { buildReviewEntries } from "../review/reviewModel";
import { createThreadReadSync } from "../threads/threadReadSync";
import {
  buildFolderThreadNavigation,
  useFolderThreadNavigation,
} from "./useFolderThreadNavigation";
import { createFolderThreadReadCursorStore } from "./folderThreadReadCursors";

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const entries = new Map<string, string>();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
  };
}

const threadId = decodeThreadId("10000000-0000-4000-8000-000000000101");

function folderThread() {
  return decodeThreadWithFolderGrant({
    id: threadId,
    projectId: "20000000-0000-4000-8000-000000000101",
    title: "Research brief",
    lifecycle: "active",
    providerInstanceId: "80000000-0000-4000-8000-0000000000b1",
    modelId: "model-one",
    version: 2,
    createdAt: "2026-08-01T20:00:00.000Z",
    updatedAt: "2026-08-01T20:00:00.000Z",
  });
}

describe("buildFolderThreadNavigation", () => {
  it("projects active bound threads for the Project sidebar and omits deleted history", () => {
    const active = folderThread();
    const archived = {
      ...active,
      id: decodeThreadId("10000000-0000-4000-8000-000000000102"),
      lifecycle: "archived" as const,
    };

    expect(buildFolderThreadNavigation([active, archived])).toEqual([
      {
        threadId: String(threadId),
        title: "Research brief",
        projectId: "20000000-0000-4000-8000-000000000101",
        providerInstanceId: "80000000-0000-4000-8000-0000000000b1",
        modelId: "model-one",
        createdAt: "2026-08-01T20:00:00.000Z",
        updatedAt: "2026-08-01T20:00:00.000Z",
      },
    ]);
  });

  it("marks a Work row working when the host projects the thread as executing", () => {
    const active = folderThread();

    expect(buildFolderThreadNavigation([active], [{ threadId, executing: true }])).toEqual([
      {
        activity: "working",
        threadId: String(threadId),
        title: "Research brief",
        projectId: "20000000-0000-4000-8000-000000000101",
        providerInstanceId: "80000000-0000-4000-8000-0000000000b1",
        modelId: "model-one",
        createdAt: "2026-08-01T20:00:00.000Z",
        updatedAt: "2026-08-01T20:00:00.000Z",
      },
    ]);
  });

  it("ages a Work row by its last turn, which the thread's record does not follow", () => {
    const active = folderThread();
    const lastTurnAt = "2026-08-04T09:30:00.000Z";
    const updatedAt = (runtime: Parameters<typeof buildFolderThreadNavigation>[1]) =>
      buildFolderThreadNavigation([active], runtime)[0]?.updatedAt;

    // The record is three days old; the host lists the last turn apart.
    expect(updatedAt([{ threadId, executing: false, lastTurnAt }])).toBe(lastTurnAt);
    // A thread that never ran a turn, and an older host, list none.
    expect(updatedAt([{ threadId, executing: false }])).toBe(active.updatedAt);
    // A turn older than the record does not move the row back.
    expect(
      updatedAt([{ threadId, executing: false, lastTurnAt: "2026-07-30T09:30:00.000Z" }]),
    ).toBe(active.updatedAt);
  });

  it("carries a running turn's start time, latest step and progress onto the Work row", () => {
    const active = folderThread();
    const [row] = buildFolderThreadNavigation(
      [active],
      [
        {
          threadId,
          executing: true,
          turnStartedAt: "2026-10-06T12:00:00.000Z",
          liveStep: { kind: "tool", tool: "Command", argument: "ls" },
          turnProgress: { completed: 2, total: 5 },
          runningTerminalCount: 1,
        },
      ],
    );
    expect(row).toMatchObject({
      activity: "working",
      turnStartedAt: "2026-10-06T12:00:00.000Z",
      liveStep: { kind: "tool", tool: "Command", argument: "ls" },
      turnProgress: { completed: 2, total: 5 },
      runningTerminalCount: 1,
    });
  });

  it("carries a due status line so the inbox can surface the reminder", () => {
    const active = folderThread();
    const followUpDue = {
      date: "2026-07-20",
      text: "Offer v2 signature window closed",
      state: "overdue" as const,
    };

    expect(
      buildFolderThreadNavigation([active], [{ threadId, executing: false, followUpDue }]),
    ).toEqual([
      {
        threadId: String(threadId),
        title: "Research brief",
        followUpDue,
        projectId: "20000000-0000-4000-8000-000000000101",
        providerInstanceId: "80000000-0000-4000-8000-0000000000b1",
        modelId: "model-one",
        createdAt: "2026-08-01T20:00:00.000Z",
        updatedAt: "2026-08-01T20:00:00.000Z",
      },
    ]);
  });
});

describe("useFolderThreadNavigation", () => {
  it("refreshes executing state on a timer and clears it after settlement", async () => {
    let executing = false;
    const bootstrap = vi.fn(async () =>
      decodeFolderThreadBootstrap({
        threads: [folderThread()],
        runtime: [{ threadId, executing }],
      }),
    );
    const navigation = vi.fn(async () => ({
      threads: [folderThread()],
      runtime: [{ threadId, executing }],
    }));
    const { result, unmount } = renderHook(() =>
      useFolderThreadNavigation({ bootstrap, navigation }, { navigationRefreshMs: 10 }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.navigation[0]?.activity).toBeUndefined();

    executing = true;
    await waitFor(() => expect(result.current.navigation[0]?.activity).toBe("working"));
    expect(navigation.mock.calls.length).toBeGreaterThan(0);
    expect(bootstrap).toHaveBeenCalledTimes(1);

    executing = false;
    await waitFor(() => expect(result.current.navigation[0]?.activity).toBeUndefined());
    unmount();
  });

  it("hands a chained command this window's own answer before that answer has rendered", async () => {
    const bootstrap = vi.fn(async () => decodeFolderThreadBootstrap({ threads: [folderThread()] }));
    const { result } = renderHook(() =>
      useFolderThreadNavigation({ bootstrap, navigation: vi.fn() }, { navigationRefreshMs: 0 }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const before = result.current;
    const listedVersion = before.threadNow(threadId)?.version ?? 0;
    const answered = decodeThreadWithFolderGrant({ ...folderThread(), version: listedVersion + 1 });

    act(() => {
      before.applyThread(answered);
      // The render that will list the answer has not run: the list this
      // closure holds still has the older thread.
      expect(before.bootstrap?.threads[0]?.version).toBe(listedVersion);
      expect(before.threadNow(threadId)?.version).toBe(listedVersion + 1);
    });

    expect(result.current.threadNow(threadId)?.version).toBe(listedVersion + 1);
    expect(result.current.threadNow("no-such-thread")).toBeUndefined();

    // An answer about a thread the list does not hold (an archived one) is
    // not kept: the host may have moved the thread since, so it is asked.
    const unlisted = decodeThreadWithFolderGrant({
      ...folderThread(),
      id: "30000000-0000-4000-8000-0000000009ff",
      lifecycle: "archived",
    });
    act(() => result.current.applyThread(unlisted));
    expect(result.current.threadNow(String(unlisted.id))).toBeUndefined();

    // Its Restore's answer lists it again, so it is back in its list at once.
    const restored = decodeThreadWithFolderGrant({ ...unlisted, lifecycle: "active", version: 2 });
    act(() => result.current.applyThread(restored));
    expect(result.current.threadNow(String(restored.id))?.version).toBe(2);
    expect(result.current.navigation.map((row) => row.threadId)).toContain(String(restored.id));
  });

  it("keeps a fresh runtime sidecar when applyThread updates thread metadata", async () => {
    const bootstrap = vi.fn(async () =>
      decodeFolderThreadBootstrap({
        threads: [folderThread()],
        runtime: [{ threadId, executing: true }],
      }),
    );
    const { result } = renderHook(() =>
      useFolderThreadNavigation({ bootstrap, navigation: vi.fn() }, { navigationRefreshMs: 0 }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.navigation[0]?.activity).toBe("working");

    act(() =>
      result.current.applyThread(
        decodeThreadWithFolderGrant({
          id: threadId,
          projectId: "20000000-0000-4000-8000-000000000101",
          title: "Renamed brief",
          lifecycle: "active",
          providerInstanceId: "80000000-0000-4000-8000-0000000000b1",
          modelId: "model-one",
          version: 3,
          createdAt: "2026-08-01T20:00:00.000Z",
          updatedAt: "2026-08-02T20:00:00.000Z",
        }),
      ),
    );

    expect(result.current.navigation[0]).toMatchObject({
      activity: "working",
      title: "Renamed brief",
      updatedAt: "2026-08-02T20:00:00.000Z",
    });
  });

  it("reads the thread list again when a replacement client arrives after a refused first read", async () => {
    const accepted = vi.fn(async () => decodeFolderThreadBootstrap({ threads: [folderThread()] }));
    const refused = vi.fn((): ReturnType<typeof accepted> =>
      Promise.reject(new Error("Thread request is unauthorized.")),
    );
    const navigation = vi.fn(async () => ({ threads: [folderThread()], runtime: [] }));
    const { result, rerender } = renderHook(
      ({ bootstrap }) => useFolderThreadNavigation({ bootstrap, navigation }),
      { initialProps: { bootstrap: refused } },
    );
    await waitFor(() => expect(result.current.status).toBe("unavailable"));
    expect(result.current.errorMessage).toBe("Thread request is unauthorized.");

    rerender({ bootstrap: accepted });

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.navigation).toHaveLength(1);
    expect(refused).toHaveBeenCalledTimes(1);
    expect(accepted).toHaveBeenCalledTimes(1);
  });

  it("does not re-bootstrap or start navigation polling before the interval elapses", async () => {
    vi.useFakeTimers();
    const bootstrap = vi.fn(async () => decodeFolderThreadBootstrap({ threads: [folderThread()] }));
    const navigation = vi.fn(async () => ({ threads: [folderThread()], runtime: [] }));
    const { result, unmount } = renderHook(() =>
      useFolderThreadNavigation({ bootstrap, navigation }, { navigationRefreshMs: 1_000 }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe("ready");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(bootstrap).toHaveBeenCalledTimes(1);
    expect(navigation).not.toHaveBeenCalled();
    unmount();
    vi.useRealTimers();
  });

  it("drops a navigation response that began before the document became hidden", async () => {
    const hiddenRead = deferred<{
      readonly threads: ReadonlyArray<ReturnType<typeof folderThread>>;
      readonly runtime: [];
    }>();
    const navigation = vi.fn(() => hiddenRead.promise);
    const { result, unmount } = renderHook(() =>
      useFolderThreadNavigation(
        {
          bootstrap: async () => decodeFolderThreadBootstrap({ threads: [folderThread()] }),
          navigation,
        },
        { navigationRefreshMs: 10 },
      ),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    await waitFor(() => expect(navigation).toHaveBeenCalledTimes(1));
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    hiddenRead.resolve({
      threads: [decodeThreadWithFolderGrant({ ...folderThread(), title: "Stale title" })],
      runtime: [],
    });
    // Awaiting the read the hook itself awaited settles this on delivery order
    // rather than on a guessed number of microtasks: the hook registered its
    // continuation first, so it has already run once this resolves.
    await act(async () => {
      await hiddenRead.promise;
    });

    expect(result.current.navigation[0]?.title).toBe("Research brief");
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    unmount();
  });

  it("coalesces a burst of Machine revisions during a timer read into one follow-up and rejects an older timer read after a newer refresh", async () => {
    vi.useFakeTimers();
    try {
      const timerRead = deferred<{
        readonly threads: ReadonlyArray<ReturnType<typeof folderThread>>;
        readonly runtime: [];
      }>();
      const revisionRead = deferred<{
        readonly threads: ReadonlyArray<ReturnType<typeof folderThread>>;
        readonly runtime: [];
      }>();
      const bootstrap = vi
        .fn()
        .mockResolvedValueOnce(decodeFolderThreadBootstrap({ threads: [folderThread()] }))
        .mockResolvedValueOnce(
          decodeFolderThreadBootstrap({
            threads: [
              decodeThreadWithFolderGrant({
                ...folderThread(),
                title: "Authoritative refresh",
                updatedAt: "2026-08-03T20:00:00.000Z",
              }),
            ],
          }),
        );
      const navigation = vi
        .fn()
        .mockImplementationOnce(() => timerRead.promise)
        .mockImplementationOnce(() => revisionRead.promise)
        .mockImplementation(() => new Promise<never>(() => {}));
      const { result, rerender, unmount } = renderHook(
        ({ changeRevision }) =>
          useFolderThreadNavigation(
            { bootstrap, navigation },
            { changeRevision, navigationRefreshMs: 1_000 },
          ),
        { initialProps: { changeRevision: 0 } },
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(navigation).toHaveBeenCalledOnce();

      // Multiple change notices during an in-flight read coalesce into one follow-up.
      rerender({ changeRevision: 1 });
      rerender({ changeRevision: 2 });
      rerender({ changeRevision: 3 });
      expect(navigation).toHaveBeenCalledOnce();

      // A newer explicit refresh wins even when the older timer read resolves last.
      await act(async () => {
        await result.current.refresh();
      });
      expect(result.current.navigation[0]?.title).toBe("Authoritative refresh");

      await act(async () => {
        timerRead.resolve({
          threads: [
            decodeThreadWithFolderGrant({
              ...folderThread(),
              title: "Older title",
              updatedAt: "2026-08-01T20:30:00.000Z",
            }),
          ],
          runtime: [],
        });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(navigation).toHaveBeenCalledTimes(2);
      expect(result.current.navigation[0]?.title).toBe("Authoritative refresh");

      await act(async () => {
        revisionRead.resolve({
          threads: [
            decodeThreadWithFolderGrant({
              ...folderThread(),
              title: "Newest title",
              updatedAt: "2026-08-02T20:00:00.000Z",
            }),
          ],
          runtime: [],
        });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.navigation[0]?.title).toBe("Newest title");
      expect(navigation).toHaveBeenCalledTimes(2);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("buildFolderThreadNavigation rest and attention", () => {
  it("carries a thread's rest and says attention when the host reports it waiting on the person", () => {
    const resting = folderThread();
    const rows = buildFolderThreadNavigation(
      [
        { ...resting, completedAt: "2026-09-01T10:00:00.000Z" as never },
        {
          ...resting,
          id: "72000000-0000-4000-8000-000000000777" as never,
          snooze: { until: "2026-09-08T09:00:00.000Z", at: "2026-09-07T10:00:00.000Z" } as never,
        },
      ],
      [
        { threadId: resting.id, executing: false, awaitingInput: true },
        {
          threadId: "72000000-0000-4000-8000-000000000777" as never,
          executing: true,
          awaitingInput: true,
        },
      ],
    );
    expect(rows[0]).toMatchObject({
      activity: "attention",
      completedAt: "2026-09-01T10:00:00.000Z",
    });
    // Attention outranks working while the held turn waits on the person.
    expect(rows[1]).toMatchObject({
      activity: "attention",
      snooze: { until: "2026-09-08T09:00:00.000Z" },
    });
  });

  it("shows a thread whose running turn is waiting on an approval as needing attention", () => {
    const active = folderThread();
    expect(
      buildFolderThreadNavigation(
        [active],
        [
          {
            threadId,
            executing: true,
            awaitingInput: true,
            awaitingKind: "approval",
            askEndsOnArchive: true,
          },
        ],
      ),
    ).toEqual([
      expect.objectContaining({
        activity: "attention",
        awaitingKind: "approval",
        askEndsOnArchive: true,
      }),
    ]);
  });
});

describe("a folder thread stopped on a usage limit", () => {
  it("carries the host's limit fact onto its sidebar row", () => {
    const [row] = buildFolderThreadNavigation(
      [folderThread()],
      [{ threadId, executing: false, limited: {} }],
    );
    expect(row?.limited).toEqual({});
    expect(row?.activity).toBeUndefined();
  });

  it("carries waitingSince onto an idle Work sidebar row so it shows Waiting", async () => {
    const { resolveSidebarThreadStatus } =
      await import("@octant/domain/sidebar-thread-status-policy");
    const { threadRowStatusInput } = await import("../shell/navigationModel");
    const waitingSince = "2026-11-26T09:50:00.000Z";
    const [row] = buildFolderThreadNavigation(
      [folderThread()],
      [{ threadId, executing: false, waitingSince }],
    );
    expect(row?.waitingSince).toBe(waitingSince);
    if (row === undefined) throw new Error("Expected a Work navigation row.");
    expect(resolveSidebarThreadStatus(threadRowStatusInput(row))).toBe("waiting");
  });
});

describe("Folder threads' read state", () => {
  const otherId = decodeThreadId("10000000-0000-4000-8000-000000000102");
  const reading = (position: number | undefined) => ({
    threads: [folderThread()],
    runtime: [
      { threadId, executing: false, ...(position === undefined ? {} : { lastSequence: position }) },
    ],
  });

  it("reads a folder thread whose turn finished while the person was in another thread as ready for review, and lists it on the Review page", async () => {
    const store = createFolderThreadReadCursorStore(memoryStorage());
    store.seedBaseline(4);
    const bootstrap = vi.fn(async () => decodeFolderThreadBootstrap(reading(9)));
    const { result, unmount } = renderHook(() =>
      useFolderThreadNavigation(
        { bootstrap, navigation: bootstrap },
        { navigationRefreshMs: 0, readCursorStore: store, watchedThreadId: String(otherId) },
      ),
    );

    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));
    expect(
      buildReviewEntries({
        threads: result.current.navigation.map((thread) => ({ mode: "work" as const, thread })),
        projectNames: new Map(),
        unfiledLabel: "No Project",
      }),
    ).toHaveLength(1);
    unmount();
  });

  it("clears ready for review on this device once the thread is opened, and again for the next turn only", async () => {
    const store = createFolderThreadReadCursorStore(memoryStorage());
    store.seedBaseline(4);
    let position = 9;
    const bootstrap = vi.fn(async () => decodeFolderThreadBootstrap(reading(position)));
    const { result, rerender, unmount } = renderHook(
      (props: { readonly watched: string }) =>
        useFolderThreadNavigation(
          { bootstrap, navigation: bootstrap },
          { navigationRefreshMs: 10, readCursorStore: store, watchedThreadId: props.watched },
        ),
      { initialProps: { watched: String(otherId) } },
    );
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));

    rerender({ watched: String(threadId) });
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));

    rerender({ watched: String(otherId) });
    position = 12;
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));
    unmount();
  });

  it("ages the row by the last turn a bootstrap lists on its runtime row", async () => {
    const lastTurnAt = "2026-08-04T09:30:00.000Z";
    const bootstrap = vi.fn(async () =>
      decodeFolderThreadBootstrap({
        threads: [folderThread()],
        runtime: [{ threadId, executing: false, lastSequence: 9, lastTurnAt }],
      }),
    );
    const { result, unmount } = renderHook(() =>
      useFolderThreadNavigation({ bootstrap, navigation: bootstrap }, { navigationRefreshMs: 0 }),
    );

    await waitFor(() => expect(result.current.navigation[0]?.updatedAt).toBe(lastTurnAt));
    unmount();
  });

  it("never reads a Work row unread when an older host reports no position", async () => {
    const store = createFolderThreadReadCursorStore(memoryStorage());
    store.seedBaseline(0);
    const bootstrap = vi.fn(async () => decodeFolderThreadBootstrap(reading(undefined)));
    const { result, unmount } = renderHook(() =>
      useFolderThreadNavigation(
        { bootstrap, navigation: bootstrap },
        { navigationRefreshMs: 0, readCursorStore: store },
      ),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.navigation[0]).not.toHaveProperty("unread");
    unmount();
  });

  it("starts a first look at a host with nothing to review", async () => {
    const store = createFolderThreadReadCursorStore(memoryStorage());
    const bootstrap = vi.fn(async () => decodeFolderThreadBootstrap(reading(30)));
    const { result, unmount } = renderHook(() =>
      useFolderThreadNavigation(
        { bootstrap, navigation: bootstrap },
        { navigationRefreshMs: 0, readCursorStore: store, watchedThreadId: String(otherId) },
      ),
    );

    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));
    unmount();
  });
  it("reads a host's first turn as unread when its first look listed no activity", async () => {
    const store = createFolderThreadReadCursorStore(memoryStorage());
    const bootstrap = vi.fn(async () =>
      decodeFolderThreadBootstrap({ ...reading(undefined), activity: [] }),
    );
    let position: number | undefined;
    const navigation = vi.fn(async () => decodeFolderThreadBootstrap(reading(position)));
    const { result, unmount } = renderHook(() =>
      useFolderThreadNavigation(
        { bootstrap, navigation },
        { navigationRefreshMs: 10, readCursorStore: store, watchedThreadId: String(otherId) },
      ),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    position = 7;
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));
    unmount();
  });

  it("posts a read again when a thread is reopened after another device marked it unread", async () => {
    const sent: Array<unknown> = [];
    const readSync = createThreadReadSync({
      send: async (request) => {
        sent.push(request);
        return { kind: "recorded" };
      },
    });
    const store = createFolderThreadReadCursorStore(memoryStorage(), readSync);
    store.seedBaseline(4);
    let markedElsewhere = false;
    const bootstrap = vi.fn(async () =>
      decodeFolderThreadBootstrap({
        threads: [folderThread()],
        runtime: [
          {
            threadId,
            executing: false,
            lastSequence: 9,
            readThrough: 9,
            ...(markedElsewhere ? { markedUnread: true } : {}),
          },
        ],
      }),
    );
    const { result, rerender, unmount } = renderHook(
      (props: { readonly watched: string }) =>
        useFolderThreadNavigation(
          { bootstrap, navigation: bootstrap },
          {
            navigationRefreshMs: 10,
            readCursorStore: store,
            readSync,
            watchedThreadId: props.watched,
          },
        ),
      { initialProps: { watched: String(threadId) } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await readSync.flush();
    const readsBefore = sent.length;
    expect(readsBefore).toBe(1);

    rerender({ watched: String(otherId) });
    markedElsewhere = true;
    const reads = bootstrap.mock.calls.length;
    await waitFor(() => expect(bootstrap.mock.calls.length).toBeGreaterThan(reads + 1));

    rerender({ watched: String(threadId) });
    await act(async () => readSync.flush());
    expect(sent).toHaveLength(readsBefore + 1);
    expect(sent.at(-1)).toEqual({
      kind: "read-through",
      positions: [{ mode: "work", threadId: String(threadId), sequence: 9 }],
    });
    unmount();
  });

  it("reads a finished folder thread as read once Mark as read runs, and as unread again after Mark as unread", async () => {
    const store = createFolderThreadReadCursorStore(memoryStorage());
    store.seedBaseline(4);
    const bootstrap = vi.fn(async () => decodeFolderThreadBootstrap(reading(9)));
    const { result, unmount } = renderHook(() =>
      useFolderThreadNavigation(
        { bootstrap, navigation: bootstrap },
        { navigationRefreshMs: 0, readCursorStore: store, watchedThreadId: String(otherId) },
      ),
    );
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));

    act(() => result.current.markThreadRead(String(threadId)));
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));

    act(() => result.current.markThreadUnread(String(threadId)));
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));
    unmount();
  });

  it("marks lasting folder Project conversations as coordinator rows with projectConversation set", async () => {
    const base = reading(2);
    const bootstrap = vi.fn(async () =>
      decodeFolderThreadBootstrap({
        ...base,
        projectConversationIds: [String(threadId)],
      }),
    );
    const { result, unmount } = renderHook(() =>
      useFolderThreadNavigation({ bootstrap, navigation: bootstrap }, { navigationRefreshMs: 0 }),
    );
    await waitFor(() => expect(result.current.navigation).toHaveLength(1));
    expect(result.current.navigation[0]).toMatchObject({
      threadId: String(threadId),
      coordinator: true,
      projectConversation: true,
    });
    unmount();
  });

  it("preserves an unread coordinator reply when a routine background turn completes later", async () => {
    const store = createFolderThreadReadCursorStore(memoryStorage());
    store.seedBaseline(4);
    const afterRoutine = {
      threads: [folderThread()],
      runtime: [
        {
          threadId,
          executing: false,
          lastSequence: 6,
          routineBackgroundOnly: true as const,
          notableLastSequence: 5,
        },
      ],
    };
    const bootstrap = vi.fn(async () => decodeFolderThreadBootstrap(afterRoutine));
    const { result, unmount } = renderHook(() =>
      useFolderThreadNavigation(
        { bootstrap, navigation: bootstrap },
        { navigationRefreshMs: 0, readCursorStore: store, watchedThreadId: String(otherId) },
      ),
    );
    // Read cursor is 4, notable reply at 5, routine turn at 6 -> stays unread.
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));

    // Read cursor at 5 (caught up to the notable reply) + routine turn at 6 -> stays read.
    act(() => store.mark(String(threadId), 5));
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));
    unmount();
  });

  it("preserves cross-mode coordinatorMode through useFolderThreadNavigation and defaults same-mode Work workers to work", async () => {
    const codeCoordId = decodeThreadId("10000000-0000-4000-8000-000000000501");
    const workCoordId = decodeThreadId("10000000-0000-4000-8000-000000000502");
    const crossModeWorkerId = decodeThreadId("10000000-0000-4000-8000-000000000503");
    const sameModeWorkerId = decodeThreadId("10000000-0000-4000-8000-000000000504");

    const collidingWorkCoordinator = decodeThreadWithFolderGrant({
      ...folderThread(),
      id: codeCoordId,
      title: "Colliding Work coordinator",
    });
    const workCoordinator = decodeThreadWithFolderGrant({
      ...folderThread(),
      id: workCoordId,
      title: "Work docs lead",
    });
    const crossModeWorker = decodeThreadWithFolderGrant({
      ...folderThread(),
      id: crossModeWorkerId,
      title: "Code-owned Work worker",
      coordinatorThreadId: codeCoordId,
      coordinatorMode: "code",
    });
    const sameModeWorker = decodeThreadWithFolderGrant({
      ...folderThread(),
      id: sameModeWorkerId,
      title: "Work-owned Work worker",
      coordinatorThreadId: workCoordId,
    });

    const bootstrap = vi.fn(async () =>
      decodeFolderThreadBootstrap({
        threads: [collidingWorkCoordinator, workCoordinator, crossModeWorker, sameModeWorker],
        runtime: [
          { threadId: crossModeWorkerId, executing: true },
          { threadId: sameModeWorkerId, executing: true },
        ],
        coordinatorThreadIds: [codeCoordId, workCoordId],
      }),
    );

    const { result, unmount } = renderHook(() =>
      useFolderThreadNavigation({ bootstrap, navigation: bootstrap }, { navigationRefreshMs: 0 }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const builtCrossMode = result.current.navigation.find(
      (row) => row.threadId === String(crossModeWorkerId),
    );
    const builtSameMode = result.current.navigation.find(
      (row) => row.threadId === String(sameModeWorkerId),
    );
    expect(builtCrossMode).toMatchObject({
      coordinatorThreadId: String(codeCoordId),
      coordinatorMode: "code",
      activity: "working",
    });
    // Cross-mode worker must not borrow a same-ID Work coordinator's title.
    expect(builtCrossMode?.coordinatorTitle).toBeUndefined();
    expect(builtSameMode).toMatchObject({
      coordinatorThreadId: String(workCoordId),
      coordinatorMode: "work",
      coordinatorTitle: "Work docs lead",
      activity: "working",
    });

    const listing = sidebarThreadsWithWorkers(
      [
        {
          threadId: String(codeCoordId),
          title: "Code release coordinator",
          projectId: "code-project",
          coordinator: true,
          mode: "code",
        },
        ...result.current.navigation.map((row) => ({ ...row, mode: "work" as const })),
      ],
      { coordinatorWorkerListing: { sidebar: false, board: false } },
    );

    // Both workers stay hidden when Show workers is off, and each counts on its true mode owner.
    expect(listing.threads.map((row) => `${row.mode}:${row.threadId}`)).toEqual([
      `code:${String(codeCoordId)}`,
      `work:${String(codeCoordId)}`,
      `work:${String(workCoordId)}`,
    ]);
    expect(
      listing.threads.find((row) => row.mode === "code" && row.threadId === String(codeCoordId))
        ?.hiddenWorkers,
    ).toEqual({ working: 1, attention: 0 });
    expect(
      listing.threads.find((row) => row.mode === "work" && row.threadId === String(codeCoordId))
        ?.hiddenWorkers,
    ).toBeUndefined();
    expect(
      listing.threads.find((row) => row.mode === "work" && row.threadId === String(workCoordId))
        ?.hiddenWorkers,
    ).toEqual({ working: 1, attention: 0 });
    unmount();
  });
});
