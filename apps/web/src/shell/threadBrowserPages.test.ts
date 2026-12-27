import { describe, expect, it } from "vitest";
import {
  threadUtilityDockKey,
  type ThreadUtilityDockKey,
  type ThreadUtilityDockState,
  type ThreadUtilityDockStates,
} from "./rightUtilityDockSelection";
import { threadBrowserPagesOf } from "./threadBrowserPages";

const first = threadUtilityDockKey("code", "thread-1");
const second = threadUtilityDockKey("work", "thread-2");

function statesOf(
  ...entries: ReadonlyArray<readonly [ThreadUtilityDockKey, ThreadUtilityDockState]>
): ThreadUtilityDockStates {
  return new Map(entries);
}

const threePages: ThreadUtilityDockState = {
  tabs: [
    { id: "browser", surface: "browser" },
    { id: "terminal-1", surface: "terminal" },
    { id: "page-2", surface: "browser", browserContextId: "context-2" },
    { id: "page-3", surface: "browser" },
  ],
  active: "page-2",
};

describe("threadBrowserPagesOf", () => {
  it("lists a thread's Browser pages in the order of its page row, each with its context", () => {
    expect(threadBrowserPagesOf(statesOf([first, threePages])).get(first)).toEqual([
      { tabId: "browser" },
      { tabId: "page-2", contextId: "context-2", viewed: true },
      { tabId: "page-3" },
    ]);
  });

  it("leaves out a thread whose Browser has no page in a context of its own", () => {
    const pages = threadBrowserPagesOf(
      statesOf(
        [first, { tabs: [{ id: "browser", surface: "browser" }], active: "browser" }],
        [second, { tabs: [{ id: "terminal-1", surface: "terminal" }], active: "terminal-1" }],
      ),
    );
    expect(pages.size).toBe(0);
  });

  it("hands back the same lists while no page changes", () => {
    const before = threadBrowserPagesOf(statesOf([first, threePages]));
    // Another tab in front and a split are changes to the panel, not to its pages.
    const after = threadBrowserPagesOf(
      statesOf([
        first,
        {
          ...threePages,
          active: "terminal-1",
          split: { start: "terminal-1", end: "page-2", share: 0.5 },
        },
      ]),
      undefined,
      before,
    );
    expect(after).toBe(before);
  });

  it("leaves out the thread whose Browser the panel shows, and lists it again once hidden", () => {
    const states = statesOf(
      [first, threePages],
      [
        second,
        {
          tabs: [{ id: "page-9", surface: "browser", browserContextId: "context-9" }],
          active: "page-9",
        },
      ],
    );
    const shown = threadBrowserPagesOf(states, first);
    expect([...shown.keys()]).toEqual([second]);
    const hidden = threadBrowserPagesOf(states, undefined, shown);
    expect(hidden).not.toBe(shown);
    expect([...hidden.keys()]).toEqual([first, second]);
  });

  it("lists a page again once its context is known, and drops a closed one", () => {
    const before = threadBrowserPagesOf(statesOf([first, threePages]));
    const after = threadBrowserPagesOf(
      statesOf([
        first,
        {
          tabs: [
            { id: "browser", surface: "browser" },
            { id: "page-3", surface: "browser", browserContextId: "context-3" },
          ],
          active: "page-3",
        },
      ]),
      undefined,
      before,
    );
    expect(after.get(first)).toEqual([
      { tabId: "browser" },
      { tabId: "page-3", contextId: "context-3", viewed: true },
    ]);
  });
});
