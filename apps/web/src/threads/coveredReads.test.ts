import { describe, expect, it } from "vitest";

import { createCoveredReads } from "./coveredReads";
import { createReadCursorStore } from "./readCursorStore";

function store(storageKey = "cursors") {
  const values = new Map<string, string>();
  return createReadCursorStore<string>({
    storageKey,
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => void values.set(key, value),
    },
  });
}

describe("covered reads", () => {
  it("leaves a thread unread while a page covers it, and reads it when the page closes", () => {
    const reads = createCoveredReads();
    const cursors = reads.over(store());
    reads.show(["thread-a"], true);
    cursors.markDeferred("thread-a", 4);
    cursors.markDeferred("thread-a", 7);
    expect(cursors.isUnread("thread-a", 7)).toBe(true);
    reads.show(["thread-a"], false);
    expect(cursors.isUnread("thread-a", 7)).toBe(false);
  });

  it("drops what waited when the page closes on another thread", () => {
    const reads = createCoveredReads();
    const cursors = reads.over(store());
    reads.show(["thread-a"], true);
    cursors.markDeferred("thread-a", 7);
    reads.show(["thread-b"], false);
    reads.show(["thread-a"], false);
    expect(cursors.isUnread("thread-a", 7)).toBe(true);
  });

  it("leaves a coordinator's reports unread when the page closes on another thread", () => {
    const reads = createCoveredReads();
    const cursors = reads.over(store());
    const reports = "project-reports:coordinator";
    reads.show(["coordinator"], true);
    cursors.markDeferred(reports, 7);
    reads.show(["thread-b"], false);
    expect(cursors.isUnread(reports, 7)).toBe(true);
    reads.show(["coordinator"], true);
    cursors.markDeferred(reports, 7);
    reads.show(["coordinator"], false);
    expect(cursors.isUnread(reports, 7)).toBe(false);
  });

  it("reads a Side Chat, which has no pane of its own, when the page closes", () => {
    const reads = createCoveredReads();
    const cursors = reads.over(store());
    reads.show(["thread-a"], true);
    cursors.markDeferred("side-chat", 7);
    reads.show(["thread-a"], false);
    expect(cursors.isUnread("side-chat", 7)).toBe(false);
  });

  it("reads at once on screen, and lets the person's own mark through under a page", () => {
    const reads = createCoveredReads();
    const cursors = reads.over(store());
    cursors.markDeferred("thread-a", 2);
    expect(cursors.isUnread("thread-a", 2)).toBe(false);
    reads.show(["thread-a"], true);
    cursors.mark("thread-b", 3);
    expect(cursors.isUnread("thread-b", 3)).toBe(false);
  });
});
