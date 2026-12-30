import { describe, expect, it } from "vitest";
import {
  decodeSideChatDraftPrepared,
  decodeCodeReviewCorrectionPrepared,
  decodeThreadMessageQueueCommand,
} from "@octant/contracts";
import { readQueueReceipts, saveQueueReceipt } from "../messageQueue/threadMessageQueueReceipts";
import {
  COMPOSER_THREAD_DRAFTS_STORAGE_KEY,
  applyComposerCaret,
  clampComposerCaret,
  composerDraftRecordKey,
  createComposerThreadDraftStore,
  purgeComposerThreadDrafts,
} from "./composerThreadDraftStore";

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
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

const folderlessThread = "00000000-0000-4000-8000-000000000801";
const folderThread = "00000000-0000-4000-8000-000000000802";
const checkoutThread = "00000000-0000-4000-8000-000000000803";

describe("composer thread draft store", () => {
  it("ignores other windows' persisted drafts when checking this window before a preview", () => {
    const storage = memoryStorage();
    const first = createComposerThreadDraftStore(storage);
    const draft = { text: "Mine", caretIndex: 4, stagedDropped: false };
    first.write("code", checkoutThread, draft);
    const second = createComposerThreadDraftStore(storage);
    expect(first.hasLocalDrafts()).toBe(true);
    expect(second.hasLocalDrafts()).toBe(false);
    second.write("code", checkoutThread, { ...draft, text: "Replacement" });
    first.reloadFromStorage();
    expect(first.hasLocalDrafts()).toBe(false);
    expect(second.hasLocalDrafts()).toBe(true);
    second.clear("code", checkoutThread);
    expect(second.hasLocalDrafts()).toBe(false);
  });

  it.each(["caret", "unchanged", "empty write", "empty clear"] as const)(
    "keeps queue draft identity across a %s update",
    (update) => {
      const storage = memoryStorage();
      const store = createComposerThreadDraftStore(storage);
      const empty = update === "empty write" || update === "empty clear";
      const draft = { text: "Original", caretIndex: 8, stagedDropped: false };
      if (!empty) store.write("code", checkoutThread, draft);
      const receipt = {
        host: "local",
        command: decodeThreadMessageQueueCommand({
          kind: "enqueue",
          scope: { mode: "code", threadId: checkoutThread },
          requestId: "22222222-2222-4222-8222-222222222222",
          messageId: "33333333-3333-4333-8333-333333333333",
          expectedVersion: 0,
          payload: { mode: "code", prompt: draft.text },
        }),
      };
      expect(saveQueueReceipt(receipt, storage)).toBe(true);
      const restored = createComposerThreadDraftStore(storage);
      const result =
        update === "empty clear"
          ? restored.clear("code", checkoutThread)
          : restored.write("code", checkoutThread, {
              ...draft,
              text: empty ? "" : draft.text,
              caretIndex: update === "caret" ? 2 : draft.caretIndex,
            });
      expect(result).toEqual({ status: "ok" });
      expect(readQueueReceipts(receipt.host, receipt.command.scope, storage)).toEqual({
        status: "ready",
        receipts: [receipt],
      });
      expect(createComposerThreadDraftStore(storage).read("code", checkoutThread)).toEqual(
        empty ? undefined : { ...draft, caretIndex: update === "caret" ? 2 : draft.caretIndex },
      );
    },
  );

  it("persists text and caret, then restores them from ordinary client storage", () => {
    const storage = memoryStorage();
    const store = createComposerThreadDraftStore(storage);
    store.write("chat", folderlessThread, {
      text: "half-written plan",
      caretIndex: 4,
      stagedDropped: false,
    });

    const restored = createComposerThreadDraftStore(storage);
    expect(restored.read("chat", folderlessThread)).toEqual({
      text: "half-written plan",
      caretIndex: 4,
      stagedDropped: false,
    });
    expect(storage.getItem(COMPOSER_THREAD_DRAFTS_STORAGE_KEY)).not.toContain("journal");
  });

  it("keeps one draft per thread and does not carry text across modes", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    store.write("chat", folderlessThread, {
      text: "chat draft",
      caretIndex: 2,
      stagedDropped: false,
    });
    store.write("work", folderThread, { text: "work draft", caretIndex: 0, stagedDropped: false });
    store.write("code", checkoutThread, {
      text: "code draft",
      caretIndex: 1,
      stagedDropped: false,
    });

    expect(store.read("chat", folderThread)).toBeUndefined();
    expect(store.read("work", folderlessThread)).toBeUndefined();
    expect(store.read("chat", folderlessThread)?.text).toBe("chat draft");
    expect(store.read("work", folderThread)?.text).toBe("work draft");
    expect(store.read("code", checkoutThread)?.text).toBe("code draft");
  });

  it("clears an empty draft so it cannot reappear", () => {
    const storage = memoryStorage();
    const store = createComposerThreadDraftStore(storage);
    store.write("code", checkoutThread, {
      text: "retry this",
      caretIndex: 5,
      stagedDropped: false,
    });
    store.write("code", checkoutThread, { text: "", caretIndex: 0, stagedDropped: false });

    expect(store.read("code", checkoutThread)).toBeUndefined();
    expect(storage.getItem(COMPOSER_THREAD_DRAFTS_STORAGE_KEY)).toBeNull();
  });

  it("drops every mode's draft when that thread is purged", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    store.write("chat", folderlessThread, { text: "keep me", caretIndex: 0, stagedDropped: false });
    store.write("work", folderlessThread, { text: "gone", caretIndex: 0, stagedDropped: false });
    store.write("code", checkoutThread, { text: "other", caretIndex: 0, stagedDropped: false });

    purgeComposerThreadDrafts([folderlessThread], store);

    expect(store.read("chat", folderlessThread)).toBeUndefined();
    expect(store.read("work", folderlessThread)).toBeUndefined();
    expect(store.read("code", checkoutThread)?.text).toBe("other");
  });

  it("ignores malformed storage instead of inventing a draft", () => {
    const storage = memoryStorage({
      [COMPOSER_THREAD_DRAFTS_STORAGE_KEY]: "{not json",
    });
    const store = createComposerThreadDraftStore(storage);
    expect(store.read("chat", folderlessThread)).toBeUndefined();
  });

  it("clamps a caret that sits past the restored text", () => {
    expect(clampComposerCaret(99, 4)).toBe(4);
    expect(composerDraftRecordKey("chat", folderlessThread)).toBe(
      `thread.text:${folderlessThread}`,
    );
    const element = { setSelectionRange: (start: number, end: number) => ({ start, end }) };
    applyComposerCaret(element, 99, 4);
  });

  it("starts up where reading the storage property itself throws", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("SecurityError");
      },
    });

    try {
      const store = createComposerThreadDraftStore();
      store.write("chat", folderlessThread, {
        text: "held in memory",
        caretIndex: 0,
        stagedDropped: false,
      });
      expect(store.read("chat", folderlessThread)?.text).toBe("held in memory");
    } finally {
      if (original === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
      else Object.defineProperty(globalThis, "localStorage", original);
    }
  });

  it("merges another window's draft instead of replacing the whole snapshot", () => {
    const storage = memoryStorage();
    const first = createComposerThreadDraftStore(storage);
    const second = createComposerThreadDraftStore(storage);
    first.write("chat", folderlessThread, {
      text: "thread A",
      caretIndex: 0,
      stagedDropped: false,
    });
    second.write("code", checkoutThread, { text: "thread B", caretIndex: 0, stagedDropped: false });
    // Both stores started empty. The second write must keep the first thread
    // rather than replacing storage with only thread B.

    expect(second.read("chat", folderlessThread)?.text).toBe("thread A");
    expect(JSON.parse(storage.getItem(COMPOSER_THREAD_DRAFTS_STORAGE_KEY) ?? "{}")).toEqual({
      [`thread.text:${folderlessThread}`]: { text: "thread A", caretIndex: 0 },
      [`thread.checkout:${checkoutThread}`]: { text: "thread B", caretIndex: 0 },
    });
  });

  it("reads older drafts without merging bindings, and saves only current keys", () => {
    const id = folderlessThread;
    const storage = memoryStorage({
      [COMPOSER_THREAD_DRAFTS_STORAGE_KEY]: JSON.stringify({
        [`chat:${id}`]: { text: "original", caretIndex: 1 },
        [`thread.folder:${id}`]: { text: "newer", caretIndex: 2 },
        [`work:${id}`]: { text: "older", caretIndex: 0 },
        [`code:${id}`]: { text: "checkout", caretIndex: 3 },
        [`other:${id}`]: { text: "unknown", caretIndex: 0 },
      }),
    });
    const store = createComposerThreadDraftStore(storage);
    expect(store.read("chat", id)?.text).toBe("original");
    expect(store.read("work", id)?.text).toBe("newer");
    expect(store.read("code", id)?.text).toBe("checkout");
    store.write("chat", id, { text: "changed", caretIndex: 4, stagedDropped: false });
    expect(JSON.parse(storage.getItem(COMPOSER_THREAD_DRAFTS_STORAGE_KEY) ?? "{}")).toEqual({
      [`thread.text:${id}`]: { text: "changed", caretIndex: 4 },
      [`thread.folder:${id}`]: { text: "newer", caretIndex: 2 },
      [`thread.checkout:${id}`]: { text: "checkout", caretIndex: 3 },
    });
  });

  it("adopts another window's snapshot written behind this store's back", () => {
    const storage = memoryStorage();
    const store = createComposerThreadDraftStore(storage);
    storage.setItem(
      COMPOSER_THREAD_DRAFTS_STORAGE_KEY,
      JSON.stringify({
        [`chat:${folderlessThread}`]: { text: "from another window", caretIndex: 3 },
      }),
    );
    store.reloadFromStorage();

    expect(store.read("chat", folderlessThread)).toEqual({
      text: "from another window",
      caretIndex: 3,
      stagedDropped: false,
    });
  });

  it("reports when a draft cannot be saved or removed", () => {
    const refusingWrite = createComposerThreadDraftStore({
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => undefined,
    });
    const write = refusingWrite.write("chat", folderlessThread, {
      text: "unsaved",
      caretIndex: 0,
      stagedDropped: false,
    });
    expect(write.status).toBe("unpersisted");
    expect(refusingWrite.read("chat", folderlessThread)?.text).toBe("unsaved");
    expect(refusingWrite.persistError()).toMatch(/could not be saved/);

    const refusingRemove = createComposerThreadDraftStore({
      getItem: () =>
        JSON.stringify({
          [`chat:${folderlessThread}`]: { text: "keep", caretIndex: 0 },
        }),
      setItem: () => undefined,
      removeItem: () => {
        throw new Error("blocked");
      },
    });
    const remove = refusingRemove.clear("chat", folderlessThread);
    expect(remove.status).toBe("unpersisted");
    expect(refusingRemove.read("chat", folderlessThread)).toBeUndefined();
    expect(refusingRemove.persistError()).toMatch(/could not be removed/);
  });

  it("drops drafts whose threads are no longer in authoritative state", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    store.write("code", checkoutThread, { text: "gone", caretIndex: 0, stagedDropped: false });
    store.write("code", folderlessThread, { text: "keep", caretIndex: 0, stagedDropped: false });
    store.dropUnknownThreads("code", [folderlessThread]);

    expect(store.read("code", checkoutThread)).toBeUndefined();
    expect(store.read("code", folderlessThread)?.text).toBe("keep");
  });

  it("treats a clear as a mutation so an explicit empty draft is not restored", () => {
    const store = createComposerThreadDraftStore(memoryStorage());
    store.write("chat", folderlessThread, { text: "prompt", caretIndex: 0, stagedDropped: false });
    const before = store.revision("chat", folderlessThread);
    store.clear("chat", folderlessThread);
    expect(store.revision("chat", folderlessThread)).toBe(before + 1);
    store.write("chat", folderlessThread, {
      text: "replacement",
      caretIndex: 0,
      stagedDropped: false,
    });
    store.clear("chat", folderlessThread);
    expect(store.revision("chat", folderlessThread)).toBe(before + 3);
  });
});

it("appends a returned reply to newer unsaved in-memory text on a busy source, preserving it across recovery", () => {
  const backing = memoryStorage();
  let fail = false;
  const storage = {
    ...backing,
    getItem: backing.getItem,
    removeItem: backing.removeItem,
    setItem: (key: string, value: string) => {
      if (fail) throw new Error("full");
      backing.setItem(key, value);
    },
  };
  const store = createComposerThreadDraftStore(storage);
  store.write("work", folderThread, { text: "stored text", caretIndex: 2, stagedDropped: false });
  fail = true;
  store.write("work", folderThread, {
    text: "newer busy task draft",
    caretIndex: 5,
    stagedDropped: true,
  });
  const prepared = decodeSideChatDraftPrepared({
    kind: "side-chat-draft-prepared",
    destination: {
      threadId: folderThread,
      mode: "work",
      title: "Busy task",
      version: 9,
      busy: true,
    },
    reference: {
      sidecarThreadId: folderlessThread,
      sourceThreadId: folderThread,
      sourceMode: "work",
      turnId: "00000000-0000-4000-8000-000000000811",
      attemptId: "00000000-0000-4000-8000-000000000812",
      answerDigest: "a".repeat(64),
    },
    text: "selected answer",
    omissions: [],
  });
  expect(store.appendSideChatReturn(prepared).status).toBe("unpersisted");
  expect(store.read("work", folderThread)).toMatchObject({
    text: "newer busy task draft\n\nselected answer",
    caretIndex: 5,
    stagedDropped: true,
    sideChatReturns: [prepared.reference],
  });
  fail = false;
  store.reloadFromStorage();
  expect(store.read("work", folderThread)?.text).toBe("newer busy task draft\n\nselected answer");
  store.write("work", folderThread, store.read("work", folderThread)!);
  const reopened = createComposerThreadDraftStore(storage);
  expect(reopened.read("work", folderThread)?.sideChatReturns).toEqual([prepared.reference]);
  expect(reopened.appendSideChatReturn(prepared).status).toBe("refused");
});

it.each(["", "   \n", "existing unsent text"])(
  "preserves exact existing draft %j when returning a reply and never drops corrupt provenance",
  (text) => {
    const storage = memoryStorage();
    const store = createComposerThreadDraftStore(storage);
    store.write("chat", folderlessThread, {
      text,
      caretIndex: Math.min(2, text.length),
      stagedDropped: false,
    });
    const prepared = decodeSideChatDraftPrepared({
      kind: "side-chat-draft-prepared",
      destination: { threadId: folderlessThread, mode: "chat", title: "Source", version: 1 },
      reference: {
        sidecarThreadId: folderThread,
        sourceThreadId: folderlessThread,
        sourceMode: "chat",
        turnId: folderThread,
        attemptId: checkoutThread,
        answerDigest: "b".repeat(64),
      },
      text: "answer",
      omissions: [],
    });
    expect(store.appendSideChatReturn(prepared).status).toBe("ok");
    expect(store.read("chat", folderlessThread)).toMatchObject({
      text: text.length ? `${text}\n\nanswer` : "answer",
      caretIndex: text.length ? Math.min(2, text.length) : 6,
    });
    const key = composerDraftRecordKey("chat", folderlessThread);
    storage.setItem(
      COMPOSER_THREAD_DRAFTS_STORAGE_KEY,
      JSON.stringify({
        [key]: {
          text: "edited excerpt",
          caretIndex: 2,
          sideChatReturns: [{ ...prepared.reference, answerDigest: "broken" }],
        },
      }),
    );
    store.reloadFromStorage();
    expect(store.read("chat", folderlessThread)).toMatchObject({
      text: "edited excerpt",
      sideChatReturnsInvalid: true,
    });
    expect(store.appendSideChatReturn(prepared).status).toBe("refused");
    store.clear("chat", folderlessThread);
    expect(store.appendSideChatReturn(prepared).status).toBe("ok");
  },
);

it("keeps an explicit pending clear authoritative over older persisted return text during reload", () => {
  const backing = memoryStorage();
  let failed = false;
  const storage = {
    getItem: backing.getItem,
    setItem: backing.setItem,
    removeItem: (key: string) => {
      if (failed) throw new Error("locked");
      backing.removeItem(key);
    },
  };
  const store = createComposerThreadDraftStore(storage);
  store.write("chat", folderlessThread, {
    text: "older returned excerpt",
    caretIndex: 0,
    stagedDropped: false,
    sideChatReturnsInvalid: true,
  });
  failed = true;
  expect(store.clear("chat", folderlessThread).status).toBe("unpersisted");
  store.reloadFromStorage();
  expect(store.read("chat", folderlessThread)).toBeUndefined();
  failed = false;
  store.clear("chat", folderlessThread);
  expect(createComposerThreadDraftStore(storage).read("chat", folderlessThread)).toBeUndefined();
});

function reviewCorrection() {
  return decodeCodeReviewCorrectionPrepared({
    threadId: checkoutThread,
    checkoutId: folderThread,
    text: "Selected review finding with bounded untrusted captured regions; other findings omitted.",
    references: [
      {
        threadId: checkoutThread,
        checkoutId: folderThread,
        findingId: "00000000-0000-4000-8000-000000000999",
        version: 1,
        anchorDigest: "a".repeat(64),
      },
    ],
    omissions: ["Full files omitted."],
  });
}

it("appends selected review findings to newer failed-write draft text and preserves exact references through edit/reload", () => {
  const backing = memoryStorage();
  let fail = false;
  const storage = {
    ...backing,
    getItem: backing.getItem,
    removeItem: backing.removeItem,
    setItem: (key: string, value: string) => {
      if (fail) throw new Error("full");
      backing.setItem(key, value);
    },
  };
  const store = createComposerThreadDraftStore(storage);
  store.write("code", checkoutThread, { text: "A", caretIndex: 1, stagedDropped: false });
  fail = true;
  store.write("code", checkoutThread, { text: "AB", caretIndex: 1, stagedDropped: true });
  const prepared = reviewCorrection();
  expect(store.appendReviewCorrection(prepared).status).toBe("unpersisted");
  expect(store.read("code", checkoutThread)).toMatchObject({
    text: `AB\n\n${prepared.text}`,
    caretIndex: 1,
    stagedDropped: true,
    reviewFindingReferences: prepared.references,
  });
  fail = false;
  store.reloadFromStorage();
  store.write("code", checkoutThread, {
    ...store.read("code", checkoutThread)!,
    text: "Person edited the excerpt",
    caretIndex: 3,
  });
  const reopened = createComposerThreadDraftStore(storage);
  expect(reopened.read("code", checkoutThread)).toMatchObject({
    text: "Person edited the excerpt",
    reviewFindingReferences: prepared.references,
  });
  expect(reopened.appendReviewCorrection(prepared).status).toBe("refused");
  backing.setItem(
    COMPOSER_THREAD_DRAFTS_STORAGE_KEY,
    JSON.stringify({
      [`code:${checkoutThread}`]: {
        text: "Edited excerpt with damaged provenance",
        caretIndex: 2,
        reviewFindingReferences: [{ ...prepared.references[0], anchorDigest: "broken" }],
      },
    }),
  );
  reopened.reloadFromStorage();
  expect(reopened.read("code", checkoutThread)?.reviewFindingReferencesInvalid).toBe(true);
  reopened.write("code", checkoutThread, {
    ...reopened.read("code", checkoutThread)!,
    text: "Another arbitrary edit",
  });
  expect(reopened.read("code", checkoutThread)?.reviewFindingReferencesInvalid).toBe(true);
  expect(reopened.appendReviewCorrection(prepared).status).toBe("refused");
  reopened.clear("code", checkoutThread);
  expect(reopened.read("code", checkoutThread)).toBeUndefined();
  expect(reopened.appendReviewCorrection(prepared).status).toBe("ok");
});

it.each(["", "   \n", "existing text"])(
  "preserves review-return draft %j and its useful caret",
  (text) => {
    const storage = memoryStorage();
    const store = createComposerThreadDraftStore(storage);
    store.write("code", checkoutThread, {
      text,
      caretIndex: Math.min(text.length, 2),
      stagedDropped: false,
    });
    const prepared = reviewCorrection();
    expect(store.appendReviewCorrection(prepared).status).toBe("ok");
    expect(store.read("code", checkoutThread)).toMatchObject({
      text: text.length ? `${text}\n\n${prepared.text}` : prepared.text,
      caretIndex: text.length ? Math.min(text.length, 2) : prepared.text.length,
    });
  },
);
