import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ThreadReadSendOutcome,
  ThreadReadSendRequest,
} from "@octant/client-runtime/thread-read-outbox";
import { createReadCursorStore } from "./readCursorStore";
import { createThreadReadSync } from "./threadReadSync";

function memoryStorage(seed: Record<string, string> = {}): Pick<Storage, "getItem" | "setItem"> {
  const entries = new Map(Object.entries(seed));
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
  };
}

// For every test in the file. Inside the first group only, the cross-window
// test below left fake timers on, and the next file in the shared worker
// waited 15 seconds on a real timer that never fired.
afterEach(() => {
  vi.useRealTimers();
});

describe("thread read cursors", () => {
  it("coalesces streamed read cursors while keeping the in-memory cursor current", () => {
    vi.useFakeTimers();
    const storage = countingStorage();
    const store = createReadCursorStore<string>({ storageKey: "cursors", storage });

    for (let index = 1; index <= 5_000; index += 1) store.markDeferred("thread-1", index);

    expect(store.getSnapshot().get("thread-1")).toBe(5_000);
    expect(storage.setItem).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(
      createReadCursorStore<string>({ storageKey: "cursors", storage })
        .getSnapshot()
        .get("thread-1"),
    ).toBe(5_000);
  });

  it("announces a streamed cursor once per window, not once per frame", () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    const store = createReadCursorStore<string>({ storageKey: "cursors", storage });
    let announcements = 0;
    store.subscribe(() => {
      announcements += 1;
    });

    for (let index = 1; index <= 5_000; index += 1) store.markDeferred("thread-1", index);

    // The in-memory cursor is current between beats, so a plain read never
    // waits; only the re-render announcement coalesces.
    expect(store.getSnapshot().get("thread-1")).toBe(5_000);
    expect(announcements).toBe(0);
    vi.advanceTimersByTime(250);
    expect(announcements).toBe(1);
  });

  it("announces a person's own read and unread marks immediately", () => {
    const storage = memoryStorage();
    const store = createReadCursorStore<string>({ storageKey: "cursors", storage });
    let announcements = 0;
    store.subscribe(() => {
      announcements += 1;
    });

    store.mark("thread-1", 3);
    expect(announcements).toBe(1);
    store.unmark("thread-1");
    expect(announcements).toBe(2);
  });

  it("keeps the most recently streamed thread after later marks fill the limit", () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    const store = createReadCursorStore<string>({ storageKey: "cursors", storage });

    store.markDeferred("thread-a", 1);
    store.markDeferred("thread-b", 1);
    store.markDeferred("thread-a", 2);
    vi.runAllTimers();

    const afterFlush = createReadCursorStore<string>({ storageKey: "cursors", storage });
    for (let index = 0; index < 4_999; index += 1) {
      afterFlush.markDeferred(`later-${index}`, index + 1);
    }
    vi.runAllTimers();

    const afterRestart = createReadCursorStore<string>({ storageKey: "cursors", storage });
    expect(afterRestart.getSnapshot().get("thread-a")).toBe(2);
    expect(afterRestart.getSnapshot().has("thread-b")).toBe(false);
  });

  it("keeps a thread read after the app is restarted", () => {
    const storage = memoryStorage();
    const before = createReadCursorStore<string>({ storageKey: "cursors", storage });
    before.mark("thread-1", 7);

    const after = createReadCursorStore<string>({ storageKey: "cursors", storage });

    expect(after.getSnapshot().get("thread-1")).toBe(7);
    expect(after.getMarkedUnread().has("thread-1")).toBe(false);
  });

  it("keeps a thread the user marked unread unread after a restart", () => {
    const storage = memoryStorage();
    const before = createReadCursorStore<string>({ storageKey: "cursors", storage });
    before.mark("thread-1", 7);
    before.unmark("thread-1");

    const after = createReadCursorStore<string>({ storageKey: "cursors", storage });

    expect(after.getSnapshot().has("thread-1")).toBe(false);
    expect(after.getMarkedUnread().has("thread-1")).toBe(true);
  });

  it("starts empty rather than failing when the stored record is unreadable", () => {
    const store = createReadCursorStore<string>({
      storageKey: "cursors",
      storage: memoryStorage({ cursors: "not json" }),
    });

    expect(store.getSnapshot().size).toBe(0);
    store.mark("thread-1", 3);
    expect(store.getSnapshot().get("thread-1")).toBe(3);
  });

  it("still records a read when storage refuses to keep it", () => {
    const store = createReadCursorStore<string>({
      storageKey: "cursors",
      storage: {
        getItem: () => null,
        setItem: () => {
          throw new Error("quota exceeded");
        },
      },
    });

    store.mark("thread-1", 3);

    expect(store.getSnapshot().get("thread-1")).toBe(3);
  });

  it("keeps only the newest 5,000 read threads, and every unread mark, before and after restart", () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    const before = createReadCursorStore<string>({ storageKey: "cursors", storage });

    for (let index = 0; index <= 5_000; index += 1) before.markDeferred(`read-${index}`, index + 1);
    for (let index = 0; index < 3; index += 1) before.unmark(`unread-${index}`);

    expect(before.getSnapshot().size).toBe(5_000);
    expect(before.getSnapshot().has("read-0")).toBe(false);
    expect(before.getSnapshot().get("read-5000")).toBe(5_001);
    expect(before.getMarkedUnread().size).toBe(3);

    vi.runAllTimers();
    const after = createReadCursorStore<string>({ storageKey: "cursors", storage });
    expect(after.getSnapshot()).toEqual(before.getSnapshot());
    expect(after.getMarkedUnread()).toEqual(before.getMarkedUnread());
  });

  it("still records reads when the browser denies access to default storage", () => {
    const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new DOMException("Access denied", "SecurityError");
      },
    });

    try {
      const store = createReadCursorStore<string>({ storageKey: "cursors" });
      store.mark("thread-1", 3);
      expect(store.getSnapshot().get("thread-1")).toBe(3);
    } finally {
      if (originalStorage === undefined) {
        Reflect.deleteProperty(globalThis, "localStorage");
      } else {
        Object.defineProperty(globalThis, "localStorage", originalStorage);
      }
    }
  });

  it("does not read one mode's cursors as another's", () => {
    const storage = memoryStorage();
    createReadCursorStore<string>({ storageKey: "chat", storage }).mark("thread-1", 7);

    const code = createReadCursorStore<string>({ storageKey: "code", storage });

    expect(code.getSnapshot().size).toBe(0);
  });
});

describe("thread read cursors per host", () => {
  it("keeps a thread read after hundreds of other threads are read, until it moves", () => {
    const store = createReadCursorStore<string>({
      storageKey: "cursors",
      storage: memoryStorage(),
    });
    store.seedBaseline(100);
    store.mark("thread-old", 150);
    for (let index = 0; index < 600; index += 1) store.mark(`other-${index}`, 200 + index);

    expect(store.isUnread("thread-old", 150)).toBe(false);
    expect(store.isUnread("thread-old", 151)).toBe(true);
  });

  it("drops the oldest read after the 5,000th thread and keeps every unread mark", () => {
    vi.useFakeTimers();
    const store = createReadCursorStore<string>({
      storageKey: "cursors",
      storage: memoryStorage(),
    });
    store.seedBaseline(1);
    store.unmark("marked");
    for (let index = 0; index < 5_100; index += 1) store.markDeferred(`read-${index}`, index + 10);

    expect(store.getSnapshot().size).toBe(5_000);
    expect(store.getSnapshot().has("read-0")).toBe(false);
    expect(store.getSnapshot().has("read-5099")).toBe(true);
    expect(store.isUnread("marked", 2)).toBe(true);
  });

  it("keeps a thread marked unread unread however many others are read afterwards", () => {
    const storage = memoryStorage();
    const store = createReadCursorStore<string>({ storageKey: "cursors", storage });
    store.mark("thread-1", 5);
    store.unmark("thread-1");
    for (let index = 0; index < 600; index += 1) store.mark(`other-${index}`, index + 10);

    const relaunched = createReadCursorStore<string>({ storageKey: "cursors", storage });
    expect(relaunched.isUnread("thread-1", 5)).toBe(true);
  });

  it("keeps two hosts' read cursors apart in memory and in storage", () => {
    const storage = memoryStorage();
    const first = createReadCursorStore<string>({
      storageKey: "cursors",
      hostId: "host-a",
      storage,
    });
    const second = createReadCursorStore<string>({
      storageKey: "cursors",
      hostId: "host-b",
      storage,
    });
    first.mark("thread-1", 5);
    second.mark("thread-2", 9);

    expect(second.getSnapshot().has("thread-1")).toBe(false);
    expect(second.isUnread("thread-1", 5)).toBe(true);
    const relaunched = createReadCursorStore<string>({
      storageKey: "cursors",
      hostId: "host-a",
      storage,
    });
    expect(relaunched.getSnapshot().get("thread-1")).toBe(5);
    expect(relaunched.getSnapshot().has("thread-2")).toBe(false);
  });

  it("loads a store saved by an older build with no thread newly reading as unread", () => {
    const entries = new Map<string, string>([
      [
        "old",
        JSON.stringify({
          version: 2,
          cursors: { a: 10, b: 20 },
          markedUnread: ["m"],
          order: ["a", "b", "m"],
        }),
      ],
    ]);
    const storage = {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => void entries.set(key, value),
      removeItem: (key: string) => void entries.delete(key),
    };
    const store = createReadCursorStore<string>({
      storageKey: "new",
      legacyStorageKey: "old",
      storage,
    });

    expect(store.isUnread("a", 10)).toBe(false);
    expect(store.isUnread("a", 11)).toBe(true);
    expect(store.isUnread("b", 20)).toBe(false);
    expect(store.isUnread("m", 1)).toBe(true);
    // Absent from the old record: the old answer was unread, and it stays so
    // above the baseline. Below it the thread reads as read.
    expect(store.isUnread("evicted-above", 15)).toBe(true);
    expect(store.isUnread("evicted-below", 8)).toBe(false);
    expect(entries.has("old")).toBe(false);
    expect(
      createReadCursorStore<string>({
        storageKey: "new",
        legacyStorageKey: "old",
        storage,
      }).isUnread("m", 1),
    ).toBe(true);
  });

  it("starts a first look at a host with nothing to review", () => {
    const store = createReadCursorStore<string>({
      storageKey: "cursors",
      storage: memoryStorage(),
    });
    store.seedBaseline(80);
    store.seedBaseline(500);

    expect(store.isUnread("old", 80)).toBe(false);
    expect(store.isUnread("new", 81)).toBe(true);
  });
});

function countingStorage(): Pick<Storage, "getItem" | "setItem"> & {
  readonly setItem: ReturnType<typeof vi.fn>;
} {
  const entries = new Map<string, string>();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => {
      entries.set(key, value);
    }),
  };
}

describe("thread read cursors across windows", () => {
  it("keeps a read another window recorded while this one records its own", () => {
    const storage = memoryStorage();
    const windowOne = createReadCursorStore<string>({ storageKey: "cursors", storage });
    const windowTwo = createReadCursorStore<string>({ storageKey: "cursors", storage });

    windowOne.mark("thread-1", 4);
    windowTwo.mark("thread-2", 9);

    const relaunched = createReadCursorStore<string>({ storageKey: "cursors", storage });
    expect(relaunched.getSnapshot().get("thread-1")).toBe(4);
    expect(relaunched.getSnapshot().get("thread-2")).toBe(9);
  });

  it("merges another subscribed default-storage window's write even before the storage event fires", () => {
    const storage = memoryStorage();
    const events = new EventTarget();
    const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const originalAdd = Object.getOwnPropertyDescriptor(globalThis, "addEventListener");
    const originalRemove = Object.getOwnPropertyDescriptor(globalThis, "removeEventListener");
    Object.defineProperties(globalThis, {
      localStorage: { configurable: true, value: storage },
      addEventListener: { configurable: true, value: events.addEventListener.bind(events) },
      removeEventListener: {
        configurable: true,
        value: events.removeEventListener.bind(events),
      },
    });

    try {
      const windowOne = createReadCursorStore<string>({ storageKey: "cursors" });
      const windowTwo = createReadCursorStore<string>({ storageKey: "cursors" });
      const unsubOne = windowOne.subscribe(() => undefined);
      const unsubTwo = windowTwo.subscribe(() => undefined);

      windowOne.mark("thread-1", 4);
      // No `storage` event has reached windowTwo yet.
      windowTwo.mark("thread-2", 9);

      const relaunched = createReadCursorStore<string>({ storageKey: "cursors" });
      expect(relaunched.getSnapshot().get("thread-1")).toBe(4);
      expect(relaunched.getSnapshot().get("thread-2")).toBe(9);
      unsubOne();
      unsubTwo();
    } finally {
      restoreGlobalProperty("localStorage", originalStorage);
      restoreGlobalProperty("addEventListener", originalAdd);
      restoreGlobalProperty("removeEventListener", originalRemove);
    }
  });

  it("does not let an older deferred read overwrite another window's explicit unread mark", () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    const events = new EventTarget();
    const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const originalAdd = Object.getOwnPropertyDescriptor(globalThis, "addEventListener");
    const originalRemove = Object.getOwnPropertyDescriptor(globalThis, "removeEventListener");
    Object.defineProperties(globalThis, {
      localStorage: { configurable: true, value: storage },
      addEventListener: {
        configurable: true,
        value: events.addEventListener.bind(events),
      },
      removeEventListener: {
        configurable: true,
        value: events.removeEventListener.bind(events),
      },
    });

    try {
      const windowOne = createReadCursorStore<string>({ storageKey: "cursors" });
      windowOne.mark("thread-1", 4);
      const windowTwo = createReadCursorStore<string>({ storageKey: "cursors" });
      const unsubscribe = windowTwo.subscribe(() => undefined);

      windowTwo.markDeferred("thread-1", 5);
      windowOne.unmark("thread-1");
      const event = new Event("storage");
      Object.defineProperties(event, {
        key: { value: "cursors" },
        storageArea: { value: storage },
      });
      events.dispatchEvent(event);
      vi.runAllTimers();

      const relaunched = createReadCursorStore<string>({ storageKey: "cursors" });
      expect(relaunched.getSnapshot().has("thread-1")).toBe(false);
      expect(relaunched.getMarkedUnread().has("thread-1")).toBe(true);
      unsubscribe();
    } finally {
      restoreGlobalProperty("localStorage", originalStorage);
      restoreGlobalProperty("addEventListener", originalAdd);
      restoreGlobalProperty("removeEventListener", originalRemove);
    }
  });

  it("settles a pending read before the window stops being the one in front", () => {
    const storage = memoryStorage();
    const events = new EventTarget();
    const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const originalAdd = Object.getOwnPropertyDescriptor(globalThis, "addEventListener");
    const originalRemove = Object.getOwnPropertyDescriptor(globalThis, "removeEventListener");
    Object.defineProperties(globalThis, {
      localStorage: { configurable: true, value: storage },
      addEventListener: { configurable: true, value: events.addEventListener.bind(events) },
      removeEventListener: {
        configurable: true,
        value: events.removeEventListener.bind(events),
      },
    });

    try {
      const store = createReadCursorStore<string>({ storageKey: "cursors" });
      const unsubscribe = store.subscribe(() => undefined);
      // A streaming thread marks deferred. Held only in memory, a host that
      // tears its renderer down without a page lifecycle event loses the read
      // and the thread comes back unread on the next launch.
      store.markDeferred("thread-1", 42);
      expect(createReadCursorStore<string>({ storageKey: "cursors" }).getSnapshot().size).toBe(0);

      events.dispatchEvent(new Event("blur"));

      expect(
        createReadCursorStore<string>({ storageKey: "cursors" }).getSnapshot().get("thread-1"),
      ).toBe(42);
      unsubscribe();
    } finally {
      restoreGlobalProperty("localStorage", originalStorage);
      restoreGlobalProperty("addEventListener", originalAdd);
      restoreGlobalProperty("removeEventListener", originalRemove);
    }
  });

  it("settles a pending read when the page is frozen", () => {
    const storage = memoryStorage();
    const windowEvents = new EventTarget();
    const documentEvents = new EventTarget();
    const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const originalAdd = Object.getOwnPropertyDescriptor(globalThis, "addEventListener");
    const originalRemove = Object.getOwnPropertyDescriptor(globalThis, "removeEventListener");
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperties(globalThis, {
      localStorage: { configurable: true, value: storage },
      addEventListener: {
        configurable: true,
        value: windowEvents.addEventListener.bind(windowEvents),
      },
      removeEventListener: {
        configurable: true,
        value: windowEvents.removeEventListener.bind(windowEvents),
      },
      document: {
        configurable: true,
        value: {
          visibilityState: "visible",
          addEventListener: documentEvents.addEventListener.bind(documentEvents),
          removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
        },
      },
    });

    try {
      const store = createReadCursorStore<string>({ storageKey: "cursors" });
      const unsubscribe = store.subscribe(() => undefined);
      store.markDeferred("thread-1", 7);

      // The Page Lifecycle API dispatches `freeze` on the document; a window
      // listener never runs for it.
      documentEvents.dispatchEvent(new Event("freeze"));

      expect(
        createReadCursorStore<string>({ storageKey: "cursors" }).getSnapshot().get("thread-1"),
      ).toBe(7);
      unsubscribe();
    } finally {
      restoreGlobalProperty("localStorage", originalStorage);
      restoreGlobalProperty("addEventListener", originalAdd);
      restoreGlobalProperty("removeEventListener", originalRemove);
      restoreGlobalProperty("document", originalDocument);
    }
  });
});

describe("thread read cursors shared with the host", () => {
  function syncedStore(answer: () => ThreadReadSendOutcome = () => ({ kind: "recorded" })) {
    const sent: Array<ThreadReadSendRequest> = [];
    const sync = createThreadReadSync({
      send: async (request) => {
        sent.push(request);
        return answer();
      },
    });
    sync.observe(true);
    const store = createReadCursorStore<string>({
      storageKey: "cursors",
      storage: memoryStorage(),
      sync: sync.forMode("code"),
    });
    return { store, sync, sent };
  }

  it("keeps the read state it stores on the device when the host sends none", async () => {
    const sent: Array<ThreadReadSendRequest> = [];
    const sync = createThreadReadSync({
      send: async (request) => {
        sent.push(request);
        return { kind: "recorded" };
      },
    });
    // The host's rows carried no read state, so the outbox never opened.
    sync.observe(false);
    const store = createReadCursorStore<string>({
      storageKey: "cursors",
      storage: memoryStorage(),
      sync: sync.forMode("code"),
    });
    store.mark("thread-1", 12);
    store.unmark("thread-2");
    await sync.flush();
    expect(store.getSnapshot().get("thread-1")).toBe(12);
    expect(store.getMarkedUnread().has("thread-2")).toBe(true);
    expect(sent).toEqual([]);
  });

  it("stops sending to a host that answers 404 and still keeps the cursor on the device", async () => {
    const { store, sync, sent } = syncedStore(() => ({ kind: "unsupported" }));
    store.mark("thread-1", 5);
    await sync.flush();
    store.mark("thread-1", 9);
    await sync.flush();
    expect(sent).toHaveLength(1);
    expect(store.getSnapshot().get("thread-1")).toBe(9);
  });

  it("sends a mark unread to the host at once", async () => {
    const { store, sent } = syncedStore();
    store.unmark("thread-1");
    await Promise.resolve();
    expect(sent).toEqual([{ kind: "mark-unread", mode: "code", threadId: "thread-1" }]);
  });

  it("posts a read when a thread is opened even if this window had already read it", async () => {
    const { store, sync, sent } = syncedStore();
    store.mark("thread-1", 12);
    await sync.flush();
    store.mark("thread-1", 12);
    await sync.flush();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({
      kind: "read-through",
      positions: [{ mode: "code", threadId: "thread-1", sequence: 12 }],
    });
  });

  it("posts the first streamed read of a thread this window already had read, so a host Mark unread clears", async () => {
    const storage = memoryStorage();
    createReadCursorStore<string>({ storageKey: "cursors", storage }).mark("thread-1", 12);
    const sent: Array<ThreadReadSendRequest> = [];
    const sync = createThreadReadSync({
      send: async (request) => {
        sent.push(request);
        return { kind: "recorded" };
      },
    });
    sync.observe(true);
    const store = createReadCursorStore<string>({
      storageKey: "cursors",
      storage,
      sync: sync.forMode("code"),
    });
    store.markDeferred("thread-1", 12);
    store.markDeferred("thread-1", 12);
    await sync.flush();
    expect(sent).toEqual([
      { kind: "read-through", positions: [{ mode: "code", threadId: "thread-1", sequence: 12 }] },
    ]);
  });

  it("posts a read when a thread is reopened after another device marked it unread on the host", async () => {
    const { store, sync, sent } = syncedStore();
    store.markDeferred("thread-1", 12);
    await sync.flush();
    store.hostMarkedUnread("thread-1");
    store.markDeferred("thread-1", 12);
    store.markDeferred("thread-1", 12);
    await sync.flush();
    expect(sent).toEqual([
      { kind: "read-through", positions: [{ mode: "code", threadId: "thread-1", sequence: 12 }] },
      { kind: "read-through", positions: [{ mode: "code", threadId: "thread-1", sequence: 12 }] },
    ]);
  });

  it("sends a streamed read only when it moves this window's cursor, and never a project report cursor", async () => {
    const { store, sync, sent } = syncedStore();
    store.markDeferred("thread-1", 7);
    store.markDeferred("thread-1", 7);
    store.mark("project-reports:thread-1", 3);
    await sync.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      kind: "read-through",
      positions: [{ mode: "code", threadId: "thread-1", sequence: 7 }],
    });
  });
});

function restoreGlobalProperty(
  name: "localStorage" | "addEventListener" | "removeEventListener" | "document",
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor === undefined) Reflect.deleteProperty(globalThis, name);
  else Object.defineProperty(globalThis, name, descriptor);
}
