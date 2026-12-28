import { expect, it } from "vitest";
import { composerStashRecoveryKey, type ComposerStashLocation } from "./composerStashDraft";
import { currentDraftLocation, currentDraftRecordKey } from "./threadDraftMigration";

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
