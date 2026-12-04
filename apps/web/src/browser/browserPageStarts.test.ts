import { describe, expect, it, vi } from "vitest";
import {
  browserPageStartsSettled,
  noteBrowserPageStart,
  settleBrowserOffer,
} from "./browserPageStarts";

function opening(threadId: string) {
  let settle: (contextId: string | undefined) => void = () => undefined;
  noteBrowserPageStart(
    threadId,
    new Promise((resolve) => {
      settle = resolve;
    }),
  );
  return (contextId: string | undefined) => settle(contextId);
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a Browser offer the dock settles", () => {
  it("opens no tab for a page announced while a Browser tab is still opening it", async () => {
    const settle = opening("thread-a");
    const open = vi.fn();
    settleBrowserOffer({
      threadId: "thread-a",
      sessionIds: ["page-1"],
      held: () => false,
      wants: () => true,
      open,
    });
    await flush();
    expect(open).not.toHaveBeenCalled();

    settle("page-1");
    await flush();
    expect(open).not.toHaveBeenCalled();
    expect(browserPageStartsSettled("thread-a")).toBeUndefined();
  });

  it("opens the shared Browser tab once the starts settle when the announced page is none of theirs", async () => {
    const settle = opening("thread-b");
    const open = vi.fn();
    settleBrowserOffer({
      threadId: "thread-b",
      sessionIds: ["agent-page"],
      held: () => false,
      wants: () => true,
      open,
    });
    settle("tab-page");
    await flush();
    expect(open).toHaveBeenCalledOnce();
  });

  it("asks the dock again after the wait, and opens nothing for a page a tab now holds", async () => {
    const settle = opening("thread-c");
    let bound = false;
    const open = vi.fn();
    settleBrowserOffer({
      threadId: "thread-c",
      sessionIds: ["page-9"],
      held: () => bound,
      wants: () => true,
      open,
    });
    bound = true;
    settle(undefined);
    await flush();
    expect(open).not.toHaveBeenCalled();
  });

  it("opens nothing after the wait when the dock no longer wants the offer", async () => {
    // The person minimised the Browser, or moved to another thread, meanwhile.
    const settle = opening("thread-f");
    let wanted = true;
    const open = vi.fn();
    settleBrowserOffer({
      threadId: "thread-f",
      sessionIds: ["agent-page"],
      held: () => false,
      wants: () => wanted,
      open,
    });
    wanted = false;
    settle("tab-page");
    await flush();
    expect(open).not.toHaveBeenCalled();
  });

  it("opens at once when no tab of that thread is opening a page", () => {
    opening("thread-d");
    const open = vi.fn();
    settleBrowserOffer({
      threadId: "thread-e",
      sessionIds: ["page-1"],
      held: () => false,
      wants: () => true,
      open,
    });
    expect(open).toHaveBeenCalledOnce();
    const held = vi.fn();
    settleBrowserOffer({
      threadId: "thread-e",
      sessionIds: ["page-1"],
      held: () => true,
      wants: () => true,
      open: held,
    });
    expect(held).not.toHaveBeenCalled();
  });
});
