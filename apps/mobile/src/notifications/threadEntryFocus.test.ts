import { describe, expect, it, vi } from "vitest";
import { createThreadEntryFocus } from "./threadEntryFocus";

const key = { hostId: "host", threadId: "thread", mode: "work" } as const;

describe("what a notification action asks the opened thread to look at", () => {
  it("hands the request to the thread when it opens, once", () => {
    const entry = createThreadEntryFocus(() => 0);
    entry.note(key, "composer");
    const seen = vi.fn();
    entry.subscribe(key, seen);
    expect(seen).toHaveBeenCalledWith("composer");
    const later = vi.fn();
    entry.subscribe(key, later);
    expect(later).not.toHaveBeenCalled();
  });

  it("reaches a thread that is already open, and no other thread", () => {
    const entry = createThreadEntryFocus(() => 0);
    const open = vi.fn();
    const other = vi.fn();
    entry.subscribe(key, open);
    entry.subscribe({ ...key, threadId: "elsewhere" }, other);
    entry.subscribe({ ...key, mode: "chat" }, other);
    entry.note(key, "card");
    expect(open).toHaveBeenCalledWith("card");
    expect(other).not.toHaveBeenCalled();
  });

  it("forgets a request that nobody opened within a minute", () => {
    let now = 0;
    const entry = createThreadEntryFocus(() => now);
    entry.note(key, "card");
    now = 61_000;
    const seen = vi.fn();
    entry.subscribe(key, seen);
    expect(seen).not.toHaveBeenCalled();
  });
});
