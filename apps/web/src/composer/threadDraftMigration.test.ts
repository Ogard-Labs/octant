import { expect, it, vi } from "vitest";
import { composerStashRecoveryKey, type ComposerStashLocation } from "./composerStashDraft";
import {
  currentDraftLocation,
  currentDraftRecordKey,
  upgradeStashedDrafts,
} from "./threadDraftMigration";

const source: ComposerStashLocation = {
  host: "office",
  mode: "chat",
  composerId: "chat-welcome:pane",
  threadId: null,
  windowId: "window",
  projectId: "project",
  binding: "approval",
};

it.each([
  ["chat", "chat-welcome:pane", "thread.text:welcome:pane"],
  ["chat", "chat:new-thread", "thread.text:new-thread"],
  ["work", "work-overview:project", "thread.folder:overview:project"],
  ["work", "work:pane", "thread.folder:pane:pane"],
  ["code", "code:new-thread", "thread.checkout:new-thread"],
  ["code", "code", "thread.checkout:default"],
] as const)("upgrades a %s draft in %s exactly once", (mode, composerId, key) => {
  const previous = { ...source, mode, composerId };
  const current = currentDraftLocation(previous);
  expect(current).toEqual({ ...previous, composerId: key });
  expect(currentDraftLocation(current)).toBe(current);
  expect(composerStashRecoveryKey(current)).not.toBe(composerStashRecoveryKey(previous));
  expect(composerStashRecoveryKey(current)).not.toBe(
    composerStashRecoveryKey({ ...current, windowId: "another" }),
  );
});

it("never retargets a different binding, an existing thread or a queued first send", () => {
  for (const location of [
    { ...source, composerId: "work:new-thread" },
    { ...source, composerId: "work-overview:project" },
    { ...source, threadId: "chat-welcome:pane" },
    { ...source, composerId: "first-send", threadId: "thread" },
  ])
    expect(currentDraftLocation(location)).toBe(location);
});

it("translates only the prefix of a draft key, leaving the thread id opaque", () => {
  expect(currentDraftRecordKey("work:chat:old")).toBe("thread.folder:chat:old");
  expect(currentDraftRecordKey("thread.folder:chat:old")).toBe("thread.folder:chat:old");
  expect(currentDraftRecordKey("unsupported:work")).toBeUndefined();
  expect(currentDraftRecordKey("checkout")).toBeUndefined();
});

// Drive one request at a time. The upgrade must check the destination before
// deleting a recovery entry or advancing its cursor.
function draftCursor(value: unknown, primaryKey: string) {
  const result = { value, primaryKey, continue: vi.fn(), delete: vi.fn(), update: vi.fn() };
  const request: { result: typeof result; onsuccess?: () => void } = { result };
  const key: { result?: string; onsuccess?: () => void } = {};
  const store = { openCursor: () => request, getKey: vi.fn(() => key), add: vi.fn() };
  return {
    request,
    result,
    key,
    store,
    objectStore: store as unknown as IDBObjectStore,
  };
}

it.each([false, true])(
  "upgrades saved drafts and preserves a second draft at the new recovery location (occupied %s)",
  (occupied) => {
    const draft = { text: "unsent", caret: 2, files: [], context: [] };
    const entry = { id: "one", source, savedAt: 120, draft };
    const recovery = {
      location: source,
      revision: "rev",
      updatedAt: 123,
      beforeText: "earlier",
      draft,
    };
    const current = currentDraftLocation(source);
    const target = composerStashRecoveryKey(current);
    const saved = draftCursor(entry, entry.id);
    const recovered = draftCursor(recovery, composerStashRecoveryKey(source));

    upgradeStashedDrafts(saved.objectStore, recovered.objectStore);
    saved.request.onsuccess?.();
    expect(saved.result.update).toHaveBeenCalledWith({ ...entry, source: current });
    expect(saved.result.continue).toHaveBeenCalledOnce();
    recovered.request.onsuccess?.();
    expect(recovered.store.getKey).toHaveBeenCalledWith(target);
    expect(recovered.result.delete).not.toHaveBeenCalled();
    expect(recovered.result.continue).not.toHaveBeenCalled();
    if (occupied) recovered.key.result = target;
    recovered.key.onsuccess?.();
    if (occupied) {
      expect(recovered.store.add).not.toHaveBeenCalled();
      expect(saved.store.add).toHaveBeenCalledWith({
        id: expect.any(String),
        source: current,
        savedAt: recovery.updatedAt,
        draft,
      });
    } else {
      expect(saved.store.add).not.toHaveBeenCalled();
      expect(recovered.store.add).toHaveBeenCalledWith({ ...recovery, location: current }, target);
    }
    expect(recovered.result.delete).toHaveBeenCalledOnce();
    expect(recovered.result.continue).toHaveBeenCalledOnce();
  },
);

it("leaves an interrupted first send at its original receipt key", () => {
  const saved = draftCursor({}, "one");
  const recovery = draftCursor(
    { location: source, firstSend: { phase: "sending" } },
    composerStashRecoveryKey(source),
  );
  upgradeStashedDrafts(saved.objectStore, recovery.objectStore);
  recovery.request.onsuccess?.();
  expect(recovery.store.getKey).not.toHaveBeenCalled();
  expect(recovery.result.delete).not.toHaveBeenCalled();
  expect(recovery.result.continue).toHaveBeenCalledOnce();
});
