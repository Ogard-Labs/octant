import {
  composerTextWasTyped,
  forgetTypedComposerText,
  noteTypedComposerText,
} from "@octant/client-runtime/typed-composer-text";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as composerStashStore from "./composerStashStore";
import { keepNewThreadDraft, loadNewThreadDraftStore } from "./newThreadDrafts";
import {
  createNewTaskDrafts,
  discardNewThreadDraft,
  newThreadDraftScope,
} from "./useNewTaskPrompt";

const kept = vi.hoisted(() => ({
  drafts: [] as Array<{ readonly text: string; readonly typed?: true }>,
  discarded: [] as string[],
  tracked: [] as Array<{ readonly text: string; readonly typed?: true }>,
  pending: undefined as
    | {
        readonly resolve: (entry: {
          readonly id: string;
          readonly source: unknown;
          readonly savedAt: number;
          readonly draft: { readonly text: string; readonly typed?: true };
        }) => void;
        readonly reject: (reason?: unknown) => void;
      }
    | undefined,
  holdNextKeep: false,
  respectStillCurrent: false,
  failNextKeep: false,
  failNextTrack: false,
}));

function stubStashStore() {
  vi.spyOn(composerStashStore, "createComposerStashStore").mockReturnValue({
    keep: async (
      source: unknown,
      draft: { readonly text: string },
      stillCurrent?: () => boolean,
    ) => {
      if (kept.failNextKeep) {
        kept.failNextKeep = false;
        throw new Error("IndexedDB quota exceeded");
      }
      if (kept.holdNextKeep) {
        kept.holdNextKeep = false;
        return new Promise((resolve, reject) => {
          kept.pending = {
            resolve: (entry) => {
              if (kept.respectStillCurrent && stillCurrent !== undefined && !stillCurrent()) {
                resolve(undefined);
                return;
              }
              kept.drafts.push(entry.draft);
              resolve(entry);
            },
            reject,
          };
        });
      }
      if (kept.respectStillCurrent && stillCurrent !== undefined && !stillCurrent()) {
        return undefined;
      }
      kept.drafts.push(draft);
      return { id: "kept", source, savedAt: 0, draft };
    },
    discard: async (id: string) => {
      kept.discarded.push(id);
    },
    track: async (_location: unknown, draft: { readonly text: string }) => {
      if (kept.failNextTrack) {
        kept.failNextTrack = false;
        throw new Error("Recovery write failed");
      }
      kept.tracked.push(draft);
      return undefined;
    },
  } as unknown as composerStashStore.ComposerStashStore);
}

/**
 * Minimal in-memory `IDBFactory` that executes the real `composerStashStore`
 * transactions (`saved` and `recovered` stores, `host` index, `oncomplete`)
 * and lets a test pause transaction commit right after mutations run.
 */
function createInMemoryIdbFactory() {
  const saved = new Map<string, composerStashStore.SavedComposerDraft>();
  const recovered = new Map<string, composerStashStore.ComposerDraftRecovery>();
  let holdNextReadwriteComplete:
    | {
        readonly onWrite: () => void;
        readonly release: Promise<void>;
      }
    | undefined;

  function makeRequest<Value>(value: Value): IDBRequest<Value> {
    const request = {
      result: value,
      error: null,
      onsuccess: null as ((event: Event) => void) | null,
      onerror: null as ((event: Event) => void) | null,
    };
    queueMicrotask(() => {
      request.onsuccess?.(new Event("success"));
    });
    return request as unknown as IDBRequest<Value>;
  }

  function makeSavedStore(): IDBObjectStore {
    return {
      createIndex: () => undefined,
      add: (entry: composerStashStore.SavedComposerDraft) => {
        saved.set(entry.id, entry);
        return makeRequest(entry.id);
      },
      get: (id: string) => makeRequest(saved.get(id)),
      count: () => makeRequest(saved.size),
      delete: (id: string) => {
        saved.delete(id);
        return makeRequest(undefined);
      },
      index: (name: string) => {
        if (name !== "host") throw new Error(`Unexpected index: ${name}`);
        return {
          getAll: (host: string) =>
            makeRequest([...saved.values()].filter((entry) => entry.source.host === host)),
        };
      },
    } as unknown as IDBObjectStore;
  }

  function makeRecoveredStore(): IDBObjectStore {
    return {
      get: (key: string) => makeRequest(recovered.get(key)),
      getAll: () => makeRequest([...recovered.values()]),
      put: (value: composerStashStore.ComposerDraftRecovery, key: string) => {
        recovered.set(key, value);
        return makeRequest(key);
      },
      delete: (key: string) => {
        recovered.delete(key);
        return makeRequest(undefined);
      },
    } as unknown as IDBObjectStore;
  }

  const factory = {
    open: (_name: string, _version?: number) => {
      const db = {
        createObjectStore: (storeName: string) =>
          storeName === "saved" ? makeSavedStore() : makeRecoveredStore(),
        transaction: (_storeNames: ReadonlyArray<string>, mode: IDBTransactionMode) => {
          const hold = mode === "readwrite" ? holdNextReadwriteComplete : undefined;
          if (hold !== undefined) holdNextReadwriteComplete = undefined;
          let aborted = false;
          const tx = {
            error: null as DOMException | null,
            oncomplete: null as ((event: Event) => void) | null,
            onabort: null as ((event: Event) => void) | null,
            objectStore: (storeName: string) =>
              storeName === "saved" ? makeSavedStore() : makeRecoveredStore(),
            abort: () => {
              aborted = true;
              queueMicrotask(() => tx.onabort?.(new Event("abort")));
            },
          };
          // Complete after the async `use` body has queued its requests.
          setTimeout(() => {
            if (aborted) return;
            if (hold !== undefined) {
              hold.onWrite();
              void hold.release.then(() => {
                if (!aborted) tx.oncomplete?.(new Event("complete"));
              });
              return;
            }
            tx.oncomplete?.(new Event("complete"));
          }, 0);
          return tx as unknown as IDBTransaction;
        },
        close: () => undefined,
      };
      const request = {
        result: db,
        error: null,
        transaction: null,
        onupgradeneeded: null as ((event: IDBVersionChangeEvent) => void) | null,
        onsuccess: null as ((event: Event) => void) | null,
        onerror: null as ((event: Event) => void) | null,
      };
      queueMicrotask(() => {
        request.onsuccess?.(new Event("success"));
      });
      return request as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return {
    factory,
    saved,
    recovered,
    pauseNextReadwriteCommit() {
      let wrote!: () => void;
      let releaseCommit!: () => void;
      const written = new Promise<void>((resolve) => {
        wrote = resolve;
      });
      const release = new Promise<void>((resolve) => {
        releaseCommit = resolve;
      });
      holdNextReadwriteComplete = { onWrite: wrote, release };
      return { written, releaseCommit };
    },
  };
}

afterEach(() => {
  forgetTypedComposerText();
  kept.drafts.length = 0;
  kept.discarded.length = 0;
  kept.tracked.length = 0;
  kept.pending = undefined;
  kept.holdNextKeep = false;
  kept.respectStillCurrent = false;
  kept.failNextKeep = false;
  kept.failNextTrack = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("keeping New thread's draft", () => {
  it("warns before losing saved or recoverable composer content in a temporary preview", async () => {
    const { factory } = createInMemoryIdbFactory();
    vi.stubGlobal("indexedDB", factory);
    const store = composerStashStore.createComposerStashStore(factory);
    const location = {
      host: "local",
      mode: "code" as const,
      projectId: null,
      composerId: "draft",
      threadId: null,
      windowId: "preview",
    };
    const empty = { text: "", files: [], caret: 0, context: [] };
    const draft = { ...empty, text: "My work" };
    const cleared = await store.track(location, empty);
    expect(await composerStashStore.hasStoredComposerDrafts()).toBe(false);
    await store.revise(cleared, draft, "");
    expect(await composerStashStore.hasStoredComposerDrafts()).toBe(true);
    await store.keep(location, draft);
    expect(await store.readRecovery(location)).toBeUndefined();
    expect(await composerStashStore.hasStoredComposerDrafts()).toBe(true);
  });

  it("starts the next draft in the press's own turn once the store has loaded, so a key typed straight after lands there", async () => {
    vi.stubGlobal("indexedDB", {});
    stubStashStore();
    // The window's draft composer loads the store when it mounts.
    await loadNewThreadDraftStore();
    const drafts = createNewTaskDrafts("window");
    const scope = newThreadDraftScope("code");
    drafts.write(scope, "Fix the parser");

    const keeping = keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear: () => discardNewThreadDraft(drafts, "code"),
    });
    // A key is a task of its own, so anything awaited before this point would
    // let one land in the draft being kept, and leave the next one without it.
    expect(drafts.read(scope)).toBe("");
    drafts.write(scope, "T");

    await expect(keeping).resolves.toMatchObject({ status: "kept" });
    expect(kept.drafts.map(({ text }) => text)).toEqual(["Fix the parser"]);
    expect(drafts.read(scope)).toBe("T");
  });

  it("preserves edits typed while a deferred keep is pending and skips clearing the composer", async () => {
    vi.stubGlobal("indexedDB", {});
    stubStashStore();
    await loadNewThreadDraftStore();
    const drafts = createNewTaskDrafts("window");
    const scope = newThreadDraftScope("code");
    drafts.write(scope, "Fix the parser");
    const clear = vi.fn(() => discardNewThreadDraft(drafts, "code"));
    kept.holdNextKeep = true;

    const keeping = keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear,
      deferClear: true,
    });
    expect(clear).not.toHaveBeenCalled();

    // The person keeps typing while the keep transaction is still settling.
    drafts.write(scope, "Fix the parser and tests");
    kept.pending?.resolve({
      id: "stale-keep",
      source: { host: "local", mode: "code", projectId: null, composerId: scope, threadId: null },
      savedAt: 0,
      draft: { text: "Fix the parser" },
    });

    await expect(keeping).resolves.toMatchObject({ status: "changed", retracked: true });
    expect(clear).not.toHaveBeenCalled();
    expect(drafts.read(scope)).toBe("Fix the parser and tests");
    expect(kept.discarded).toEqual(["stale-keep"]);
    expect(kept.tracked.map(({ text }) => text)).toEqual(["Fix the parser and tests"]);
  });

  it("preserves the saved entry if retracking edited words into recovery fails", async () => {
    vi.stubGlobal("indexedDB", {});
    stubStashStore();
    await loadNewThreadDraftStore();
    const drafts = createNewTaskDrafts("window");
    const scope = newThreadDraftScope("code");
    drafts.write(scope, "Original draft");
    const clear = vi.fn(() => discardNewThreadDraft(drafts, "code"));
    kept.holdNextKeep = true;
    kept.failNextTrack = true;

    const keeping = keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear,
      deferClear: true,
    });

    drafts.write(scope, "Edited draft");
    kept.pending?.resolve({
      id: "keep-backup",
      source: { host: "local", mode: "code", projectId: null, composerId: scope, threadId: null },
      savedAt: 0,
      draft: { text: "Original draft" },
    });

    await expect(keeping).resolves.toEqual({ status: "changed", retracked: false });
    expect(clear).not.toHaveBeenCalled();
    expect(kept.discarded).toEqual([]);
    expect(drafts.read(scope)).toBe("Edited draft");
  });

  it("aborts a deferred keep cleanly when the store detects the draft changed before writing", async () => {
    vi.stubGlobal("indexedDB", {});
    stubStashStore();
    await loadNewThreadDraftStore();
    const drafts = createNewTaskDrafts("window");
    const scope = newThreadDraftScope("code");
    drafts.write(scope, "Fix the parser");
    const clear = vi.fn(() => discardNewThreadDraft(drafts, "code"));
    kept.holdNextKeep = true;
    kept.respectStillCurrent = true;

    const keeping = keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear,
      deferClear: true,
    });

    drafts.write(scope, "Fix the parser and tests");
    kept.pending?.resolve({
      id: "never-written",
      source: { host: "local", mode: "code", projectId: null, composerId: scope, threadId: null },
      savedAt: 0,
      draft: { text: "Fix the parser" },
    });

    await expect(keeping).resolves.toEqual({ status: "changed", retracked: false });
    expect(clear).not.toHaveBeenCalled();
    expect(drafts.read(scope)).toBe("Fix the parser and tests");
    expect(kept.drafts).toEqual([]);
    expect(kept.discarded).toEqual([]);
  });

  it("preserves typed provenance when automatically keeping a draft and drops it for untyped text", async () => {
    vi.stubGlobal("indexedDB", {});
    stubStashStore();
    await loadNewThreadDraftStore();
    const drafts = createNewTaskDrafts("window");
    const scope = newThreadDraftScope("code");
    drafts.write(scope, "I prefer tabs");
    noteTypedComposerText(`new-task:${scope}`, "I prefer tabs");

    await keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear: () => discardNewThreadDraft(drafts, "code"),
      deferClear: true,
    });
    expect(kept.drafts).toEqual([expect.objectContaining({ text: "I prefer tabs", typed: true })]);
    expect(composerTextWasTyped(`new-task:${scope}`, "I prefer tabs")).toBe(false);

    // A draft seeded by a button carries no typed claim when kept.
    drafts.write(scope, "Seeded by a button");
    await keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear: () => discardNewThreadDraft(drafts, "code"),
      deferClear: true,
    });
    expect(kept.drafts[1]?.typed).toBeUndefined();
  });

  it("keeps the committed saved entry when a delayed keep is superseded without clearing or retracking the newer draft", async () => {
    vi.stubGlobal("indexedDB", {});
    stubStashStore();
    await loadNewThreadDraftStore();
    const drafts = createNewTaskDrafts("window");
    const scope = newThreadDraftScope("code");
    const oldFile = new File(["old"], "old.png", { type: "image/png" });
    const newFile = new File(["new"], "new.png", { type: "image/png" });
    drafts.write(scope, "Older draft");
    drafts.writeImages(scope, [oldFile]);
    const clear = vi.fn(() => discardNewThreadDraft(drafts, "code"));
    let current = true;
    kept.holdNextKeep = true;

    const keeping = keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear,
      deferClear: true,
      isCurrent: () => current,
    });

    // A newer transition replaces the draft before the earlier keep finishes.
    current = false;
    drafts.write(scope, "Newer draft");
    drafts.writeImages(scope, [newFile]);

    kept.pending?.resolve({
      id: "superseded-keep",
      source: { host: "local", mode: "code", projectId: null, composerId: scope, threadId: null },
      savedAt: 0,
      draft: { text: "Older draft" },
    });

    await expect(keeping).resolves.toEqual({ status: "superseded" });
    expect(clear).not.toHaveBeenCalled();
    // Never discard the committed saved entry when keep already removed recovery.
    expect(kept.discarded).toEqual([]);
    expect(kept.tracked).toEqual([]);
    expect(drafts.read(scope)).toBe("Newer draft");
    expect(drafts.readImages(scope)).toEqual([newFile]);
  });

  it("retains a durable copy in real composerStashStore when supersession happens after keep deletes open recovery", async () => {
    const idb = createInMemoryIdbFactory();
    vi.stubGlobal("indexedDB", idb.factory);
    await loadNewThreadDraftStore();
    const realStore = composerStashStore.createComposerStashStore(idb.factory);

    const drafts = createNewTaskDrafts("window-real");
    const scope = newThreadDraftScope("code");
    const attachment = new File(["diagram-bytes"], "architecture.png", { type: "image/png" });
    drafts.write(scope, "Unsent prompt with attachment");
    drafts.writeImages(scope, [attachment]);

    const location = {
      host: "local",
      mode: "code" as const,
      projectId: null,
      composerId: scope,
      threadId: null,
      windowId: drafts.windowId,
    };
    await realStore.track(location, {
      text: "Unsent prompt with attachment",
      caret: 29,
      files: [attachment],
      context: [],
    });
    expect(await realStore.readRecovery(location)).toBeDefined();

    // Pause right after the real store transaction adds the saved entry and
    // deletes the open recovery record, then supersede the transition (e.g.
    // computer switch with no replacement recovery record written).
    const commit = idb.pauseNextReadwriteCommit();
    let current = true;
    const clear = vi.fn(() => discardNewThreadDraft(drafts, "code"));
    const keeping = keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear,
      deferClear: true,
      isCurrent: () => current,
    });

    await commit.written;
    expect(idb.saved.size).toBe(1);
    expect(idb.recovered.size).toBe(0);

    current = false;
    commit.releaseCommit();

    await expect(keeping).resolves.toEqual({ status: "superseded" });
    expect(clear).not.toHaveBeenCalled();

    // Recovery was deleted by keep, so the saved entry MUST still survive with
    // both text and attachments intact rather than deleting both copies.
    expect(await realStore.readRecovery(location)).toBeUndefined();
    const surviving = await realStore.list("local");
    expect(surviving).toHaveLength(1);
    expect(surviving[0]?.draft.text).toBe("Unsent prompt with attachment");
    expect(surviving[0]?.draft.files).toEqual([attachment]);
  });

  it("leaves open recovery intact in real composerStashStore when superseded before keep writes", async () => {
    const idb = createInMemoryIdbFactory();
    vi.stubGlobal("indexedDB", idb.factory);
    await loadNewThreadDraftStore();
    const realStore = composerStashStore.createComposerStashStore(idb.factory);

    const drafts = createNewTaskDrafts("window-real-early");
    const scope = newThreadDraftScope("code");
    const attachment = new File(["notes"], "spec.png", { type: "image/png" });
    drafts.write(scope, "Keep open in recovery");
    drafts.writeImages(scope, [attachment]);

    const location = {
      host: "local",
      mode: "code" as const,
      projectId: null,
      composerId: scope,
      threadId: null,
      windowId: drafts.windowId,
    };
    await realStore.track(location, {
      text: "Keep open in recovery",
      caret: 21,
      files: [attachment],
      context: [],
    });

    let current = true;
    const keeping = keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear: vi.fn(),
      deferClear: true,
      isCurrent: () => current,
    });
    // Flip before the IndexedDB open/transaction callback executes.
    current = false;

    await expect(keeping).resolves.toEqual({ status: "superseded" });
    // Nothing was moved to saved before the write aborted; recovery still holds the draft.
    expect(idb.saved.size).toBe(0);
    const recovered = await realStore.readRecovery(location);
    expect(recovered?.draft.text).toBe("Keep open in recovery");
    expect(recovered?.draft.files).toEqual([attachment]);
  });

  it("leaves draft text and files editable when storage fails on keep", async () => {
    vi.stubGlobal("indexedDB", {});
    stubStashStore();
    await loadNewThreadDraftStore();
    const drafts = createNewTaskDrafts("window");
    const scope = newThreadDraftScope("code");
    const attached = new File(["png"], "diagram.png", { type: "image/png" });
    drafts.write(scope, "Do not lose this");
    drafts.writeImages(scope, [attached]);
    const clear = vi.fn(() => discardNewThreadDraft(drafts, "code"));

    // Deferred clear failure leaves the draft untouched in place.
    kept.failNextKeep = true;
    await expect(
      keepNewThreadDraft({
        drafts,
        mode: "code",
        host: "local",
        projectId: null,
        clear,
        deferClear: true,
      }),
    ).resolves.toEqual({ status: "failed" });
    expect(clear).not.toHaveBeenCalled();
    expect(drafts.read(scope)).toBe("Do not lose this");
    expect(drafts.readImages(scope)).toEqual([attached]);

    // Immediate clear failure puts both text and files back when the composer is still empty.
    kept.failNextKeep = true;
    await expect(
      keepNewThreadDraft({
        drafts,
        mode: "code",
        host: "local",
        projectId: null,
        clear,
      }),
    ).resolves.toEqual({ status: "failed" });
    expect(drafts.read(scope)).toBe("Do not lose this");
    expect(drafts.readImages(scope)).toEqual([attached]);
  });

  it("detects a generation bump even when text returns to its original value while keep is pending", async () => {
    vi.stubGlobal("indexedDB", {});
    stubStashStore();
    await loadNewThreadDraftStore();
    const drafts = createNewTaskDrafts("window");
    const scope = newThreadDraftScope("code");
    drafts.write(scope, "Same text");
    const clear = vi.fn(() => discardNewThreadDraft(drafts, "code"));
    kept.holdNextKeep = true;

    const keeping = keepNewThreadDraft({
      drafts,
      mode: "code",
      host: "local",
      projectId: null,
      clear,
      deferClear: true,
    });

    // User edits and reverts to the same text while keep is in flight.
    drafts.write(scope, "Same text!");
    drafts.write(scope, "Same text");
    kept.pending?.resolve({
      id: "stale-gen",
      source: { host: "local", mode: "code", projectId: null, composerId: scope, threadId: null },
      savedAt: 0,
      draft: { text: "Same text" },
    });

    await expect(keeping).resolves.toEqual({ status: "changed", retracked: true });
    expect(clear).not.toHaveBeenCalled();
    expect(kept.discarded).toEqual(["stale-gen"]);
    expect(drafts.read(scope)).toBe("Same text");
  });
});
