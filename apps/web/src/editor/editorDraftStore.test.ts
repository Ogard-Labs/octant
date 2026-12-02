import { afterEach, describe, expect, it, vi } from "vitest";
import { createEditorDraftStore } from "./editorDraftStore";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("editor recovery", () => {
  it("recovers after recreating the store, isolates hosts, and removes saved drafts", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
    createEditorDraftStore("host-a", storage).write("file", "unsaved");
    expect(createEditorDraftStore("host-b", storage).read("file")).toBeUndefined();
    const recovered = createEditorDraftStore("host-a", storage);
    expect(recovered.read("file")).toBe("unsaved");
    recovered.clear("file");
    expect(createEditorDraftStore("host-a", storage).read("file")).toBeUndefined();
  });
  it("keeps edits usable and reports when storage refuses writes", () => {
    const store = createEditorDraftStore("host", {
      getItem: () => null,
      setItem: () => {
        throw Error("quota");
      },
      removeItem: () => undefined,
    });
    store.write("file", "my work");
    expect(store.read("file")).toBe("my work");
    expect(store.error?.()).toContain("Save before closing");
  });
  it("warns until every memory-only draft is saved or discarded", () => {
    const values = new Map<string, string>();
    const store = createEditorDraftStore("host", {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        if (value.length > 8) throw Error("quota");
        values.set(key, value);
      },
      removeItem: (key) => {
        values.delete(key);
      },
    });
    store.write("first", "a large unsaved draft");
    store.write("first:base", "revision");
    expect(store.error?.()).toContain("Save before closing");
    expect(store.read("first")).toBe("a large unsaved draft");
    store.write("second", "another large draft");
    store.clear("first:base");
    expect(store.error?.()).toContain("Save before closing");
    store.write("first", "short");
    expect(store.error?.()).toContain("Save before closing");
    store.clear("second");
    expect(store.error?.()).toBeUndefined();
    expect(
      createEditorDraftStore("host", {
        getItem: (key) => values.get(key) ?? null,
        setItem: () => undefined,
        removeItem: () => undefined,
      }).read("first"),
    ).toBe("short");
  });

  it("shares pending debounced writes across stores on the same storage and scope, and drops global listeners once flushed", () => {
    vi.useFakeTimers();
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
    const addWindow = vi.fn();
    const removeWindow = vi.fn();
    vi.stubGlobal("window", {
      addEventListener: addWindow,
      removeEventListener: removeWindow,
    });

    // Creating stores does not attach global window listeners.
    const editorStore = createEditorDraftStore("host-a", storage, { persistDebounceMs: 250 });
    const replaceStore = createEditorDraftStore("host-a", storage, { persistDebounceMs: 250 });
    const otherHostStore = createEditorDraftStore("host-b", storage, { persistDebounceMs: 250 });
    expect(addWindow).not.toHaveBeenCalled();

    // Debounced write is immediately visible to a sibling store on the same scope.
    editorStore.write("src/app.ts", "edited draft");
    expect(values.size).toBe(0);
    expect(replaceStore.read("src/app.ts")).toBe("edited draft");
    expect(otherHostStore.read("src/app.ts")).toBeUndefined();
    expect(addWindow).toHaveBeenCalledWith("pagehide", expect.any(Function));

    // Flushing writes to storage and removes global listeners when no pending writes remain.
    vi.advanceTimersByTime(250);
    expect(values.size).toBe(1);
    expect(removeWindow).toHaveBeenCalledWith("pagehide", expect.any(Function));

    // Clearing from a sibling store cancels a pending write before the timer fires.
    editorStore.write("src/app.ts", "second unsaved edit");
    replaceStore.clear("src/app.ts");
    vi.advanceTimersByTime(250);
    expect(editorStore.read("src/app.ts")).toBeUndefined();
    expect(values.size).toBe(0);
  });

  it("notifies subscribers when a debounced write fails asynchronously and when it recovers", () => {
    vi.useFakeTimers();
    const values = new Map<string, string>();
    let rejectWrites = true;
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (rejectWrites) throw Error("quota");
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
    const store = createEditorDraftStore("host-a", storage, { persistDebounceMs: 250 });
    const seen: Array<string | undefined> = [];
    const unsubscribe = store.subscribeError?.((next) => seen.push(next));

    store.write("src/app.ts", "unsaved edit");
    expect(store.error?.()).toBeUndefined();
    expect(seen).toEqual([]);

    vi.advanceTimersByTime(250);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("Save before closing");

    rejectWrites = false;
    store.write("src/app.ts", "saved edit");
    vi.advanceTimersByTime(250);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBeUndefined();
    unsubscribe?.();
  });
});
