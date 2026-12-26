import { describe, expect, it } from "vitest";
import {
  addThreadUtilityTab,
  addUtilityTabState,
  announcedBrowserSessionsHeld,
  changeDisplayedUtilityState,
  closeThreadUtilityTab,
  closeUtilityTabState,
  browserPageOf,
  MIN_DOCK_SPLIT_SHARE,
  moveBarEntry,
  moveUtilityTab,
  openPullRequestUtilityTabState,
  openThreadPullRequestUtilityTab,
  openThreadUtilityTab,
  openUtilityTabState,
  pullRequestUtilityTabId,
  readBottomPanelToolPresentation,
  readUtilityDockOpen,
  readUtilityDockPresentation,
  removeUtilityTabs,
  resizeUtilityTabSplit,
  retainAvailableUtilityTabs,
  selectThreadUtilityTab,
  selectUtilityTabState,
  showPageAlone,
  showPagesSideBySide,
  showUtilityTabAlone,
  showUtilityTabBeside,
  shownUtilityTabIds,
  threadUtilityDockKey,
  threadUtilityDockState,
  updateThreadUtilityTabBrowserContext,
  withoutSplit,
  writeBottomPanelToolPresentation,
  writeUtilityDockPresentation,
  type ThreadUtilityDockState,
  type ThreadUtilityDockStates,
} from "./rightUtilityDockSelection";
import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";

/** Reads one stored panel record back the way a window does. */
function readStored(record: Readonly<Record<string, unknown>>) {
  const localStorage = memoryStorage();
  const key = threadUtilityDockKey("code", "thread-a");
  localStorage.setItem(
    "octant.shell.utility-dock.window-a.v1",
    JSON.stringify({ open: true, threads: { [key]: record } }),
  );
  return threadUtilityDockState(
    readUtilityDockPresentation({ localStorage }, "window-a").threads,
    key,
  );
}

describe("thread-owned right utility dock tabs", () => {
  it("adds independent Browser and Terminal instances while singleton tools stay singular", () => {
    const browserOne = "10000000-0000-4000-8000-000000000001";
    const browserTwo = "10000000-0000-4000-8000-000000000002";
    const terminalOne = "10000000-0000-4000-8000-000000000003";
    let state: Parameters<typeof addUtilityTabState>[0] = { tabs: [] };

    state = addUtilityTabState(state, "browser", browserOne);
    state = addUtilityTabState(state, "browser", browserTwo);
    state = addUtilityTabState(state, "terminal", terminalOne);
    state = addUtilityTabState(state, "files", "10000000-0000-4000-8000-000000000004");
    state = addUtilityTabState(state, "files", "10000000-0000-4000-8000-000000000005");

    expect(state).toEqual({
      tabs: [
        { id: browserOne, surface: "browser" },
        { id: browserTwo, surface: "browser" },
        { id: terminalOne, surface: "terminal" },
        { id: "files", surface: "files" },
      ],
      active: "files",
    });
  });

  it("binds a dedicated Browser context to the tab that adopted it", () => {
    const key = threadUtilityDockKey("code", "thread-a");
    const tabId = "10000000-0000-4000-8000-000000000001";
    const contextId = "60000000-0000-4000-8000-000000000001";
    let states: ThreadUtilityDockStates = new Map();

    states = addThreadUtilityTab(states, key, "browser", tabId, contextId);

    expect(threadUtilityDockState(states, key)).toEqual({
      tabs: [{ id: tabId, surface: "browser", browserContextId: contextId }],
      active: tabId,
    });
  });

  it("opens the shared Browser tab rather than a dedicated instance", () => {
    const key = threadUtilityDockKey("code", "thread-a");
    const dedicatedId = "10000000-0000-4000-8000-000000000001";
    let states: ThreadUtilityDockStates = new Map();

    states = addThreadUtilityTab(states, key, "browser", dedicatedId);
    states = openThreadUtilityTab(states, key, "browser");

    // An announced agent session belongs to the thread's shared context, so
    // the reveal selects the singleton tab instead of whichever dedicated
    // instance a link open added first.
    expect(threadUtilityDockState(states, key)).toEqual({
      tabs: [
        { id: dedicatedId, surface: "browser" },
        { id: "browser", surface: "browser" },
      ],
      active: "browser",
    });

    states = openThreadUtilityTab(states, key, "browser");
    expect(threadUtilityDockState(states, key).active).toBe("browser");
  });

  it("restores each thread's open tabs and selected tab without sharing state", () => {
    const first = threadUtilityDockKey("code", "thread-a");
    const second = threadUtilityDockKey("code", "thread-b");
    let states: ThreadUtilityDockStates = new Map();

    states = openThreadUtilityTab(states, first, "browser");
    states = openThreadUtilityTab(states, first, "terminal");
    states = openThreadUtilityTab(states, second, "ios-simulator");

    expect(threadUtilityDockState(states, first)).toEqual({
      tabs: [
        { id: "browser", surface: "browser" },
        { id: "terminal", surface: "terminal" },
      ],
      active: "terminal",
    });
    expect(threadUtilityDockState(states, second)).toEqual({
      tabs: [{ id: "ios-simulator", surface: "ios-simulator" }],
      active: "ios-simulator",
    });

    states = selectThreadUtilityTab(states, first, "browser");
    states = closeThreadUtilityTab(states, first, "browser");
    expect(threadUtilityDockState(states, first)).toEqual({
      tabs: [{ id: "terminal", surface: "terminal" }],
      active: "terminal",
    });
    expect(threadUtilityDockState(states, second).active).toBe("ios-simulator");
  });

  it("drops tools the host no longer offers without rebinding the remaining selection", () => {
    expect(
      retainAvailableUtilityTabs(
        {
          tabs: [
            { id: "browser", surface: "browser" },
            { id: "plan", surface: "plan" },
            { id: "terminal", surface: "terminal" },
          ],
          active: "plan",
        },
        new Set(["browser", "terminal"]),
      ),
    ).toEqual({
      tabs: [
        { id: "browser", surface: "browser" },
        { id: "terminal", surface: "terminal" },
      ],
      active: "terminal",
    });
  });

  it("removes bottom-panel tools from the dock without losing other tabs", () => {
    expect(
      removeUtilityTabs(
        {
          tabs: [
            { id: "browser", surface: "browser" },
            { id: "terminal", surface: "terminal" },
            { id: "files", surface: "files" },
          ],
          active: "terminal",
        },
        new Set(["browser", "terminal"]),
      ),
    ).toEqual({ tabs: [{ id: "files", surface: "files" }], active: "files" });
  });
});

describe("thread utility presentation persistence", () => {
  it("restores repeatable Browser identities and their isolated contexts", () => {
    const localStorage = memoryStorage();
    const key = threadUtilityDockKey("code", "thread-a");
    const browserOne = "10000000-0000-4000-8000-000000000001";
    const browserTwo = "10000000-0000-4000-8000-000000000002";
    let states: ThreadUtilityDockStates = new Map();
    states = addThreadUtilityTab(states, key, "browser", browserOne);
    states = addThreadUtilityTab(states, key, "browser", browserTwo);
    states = updateThreadUtilityTabBrowserContext(
      states,
      key,
      browserTwo,
      "60000000-0000-4000-8000-000000000002",
    );

    writeUtilityDockPresentation({ localStorage }, "window-a", { open: true, threads: states });

    expect(
      threadUtilityDockState(
        readUtilityDockPresentation({ localStorage }, "window-a").threads,
        key,
      ),
    ).toEqual({
      tabs: [
        { id: browserOne, surface: "browser" },
        {
          id: browserTwo,
          surface: "browser",
          browserContextId: "60000000-0000-4000-8000-000000000002",
        },
      ],
      active: browserTwo,
    });
  });

  it("restores a window's thread dock tabs and selected tool after a reload", () => {
    const localStorage = memoryStorage();
    const first = threadUtilityDockKey("code", "thread-a");
    const second = threadUtilityDockKey("code", "thread-b");
    let states: ThreadUtilityDockStates = new Map();
    states = openThreadUtilityTab(states, first, "browser");
    states = openThreadUtilityTab(states, first, "terminal");
    states = selectThreadUtilityTab(states, first, "browser");
    states = openThreadUtilityTab(states, second, "files");

    writeUtilityDockPresentation({ localStorage }, "window-a", { open: true, threads: states });
    const restored = readUtilityDockPresentation({ localStorage }, "window-a");

    expect(restored.open).toBe(true);
    expect(threadUtilityDockState(restored.threads, first)).toEqual({
      tabs: [
        { id: "browser", surface: "browser" },
        { id: "terminal", surface: "terminal" },
      ],
      active: "browser",
    });
    expect(threadUtilityDockState(restored.threads, second)).toEqual({
      tabs: [{ id: "files", surface: "files" }],
      active: "files",
    });
  });

  it("keeps each window's dock tools from another window", () => {
    const localStorage = memoryStorage();
    const key = threadUtilityDockKey("code", "thread-a");
    writeUtilityDockPresentation({ localStorage }, "window-a", {
      open: true,
      threads: openThreadUtilityTab(new Map(), key, "terminal"),
    });
    expect(readUtilityDockPresentation({ localStorage }, "window-b")).toEqual({
      open: false,
      threads: new Map(),
    });
  });

  it("reports no choice for a window that has never shown or hidden the dock", () => {
    expect(readUtilityDockOpen({ localStorage: memoryStorage() }, "fresh")).toBeUndefined();
  });

  it("reports the choice a window actually made", () => {
    const localStorage = memoryStorage();
    writeUtilityDockPresentation({ localStorage }, "window-a", {
      open: false,
      threads: new Map(),
    });

    expect(readUtilityDockOpen({ localStorage }, "window-a")).toBe(false);
  });

  it("keeps the dock closed until a window chooses to show it", () => {
    expect(readUtilityDockPresentation({ localStorage: memoryStorage() }, "fresh")).toEqual({
      open: false,
      threads: new Map(),
    });
  });

  it("uses the caller's default when the dock record is malformed", () => {
    const localStorage = memoryStorage();
    localStorage.setItem("octant.shell.utility-dock.window-a.v1", "not json");

    expect(readUtilityDockPresentation({ localStorage }, "window-a", true).open).toBe(true);
  });

  it("uses the caller's default when the persisted open value is invalid", () => {
    const localStorage = memoryStorage();
    localStorage.setItem(
      "octant.shell.utility-dock.window-a.v1",
      JSON.stringify({ open: "yes", threads: {} }),
    );

    expect(readUtilityDockPresentation({ localStorage }, "window-a", true).open).toBe(true);
  });

  it("keeps the dock closed once a window has closed it", () => {
    const localStorage = memoryStorage();
    writeUtilityDockPresentation({ localStorage }, "window-a", {
      open: false,
      threads: new Map(),
    });

    expect(readUtilityDockPresentation({ localStorage }, "window-a").open).toBe(false);
  });

  it("drops unknown dock surfaces and keeps the remaining selected tool", () => {
    const localStorage = memoryStorage();
    const key = threadUtilityDockKey("work", "thread-a");
    localStorage.setItem(
      "octant.shell.utility-dock.window-a.v1",
      JSON.stringify({
        open: true,
        threads: {
          [key]: { tabs: ["browser", "not-a-tool", "changes"], active: "not-a-tool" },
        },
      }),
    );

    expect(
      threadUtilityDockState(
        readUtilityDockPresentation({ localStorage }, "window-a").threads,
        key,
      ),
    ).toEqual({
      tabs: [
        { id: "browser", surface: "browser" },
        { id: "review", surface: "review" },
      ],
      active: "review",
    });
  });

  it("restores a window's bottom-panel tools for the same thread", () => {
    const localStorage = memoryStorage();
    const key = threadUtilityDockKey("code", "thread-a");
    const states = openThreadUtilityTab(new Map(), key, "terminal");
    writeBottomPanelToolPresentation({ localStorage }, "window-a", states);
    expect(
      threadUtilityDockState(readBottomPanelToolPresentation({ localStorage }, "window-a"), key),
    ).toEqual({
      tabs: [{ id: "terminal", surface: "terminal" }],
      active: "terminal",
    });
    expect(readBottomPanelToolPresentation({ localStorage }, "window-b")).toEqual(new Map());
  });
});

describe("the side panel's tabs", () => {
  function opened(...ids: ReadonlyArray<RightUtilityDockSurfaceId>) {
    let state: ThreadUtilityDockState = { tabs: [] };
    for (const id of ids) state = openUtilityTabState(state, id);
    return state;
  }
  const order = (state: ThreadUtilityDockState) => state.tabs.map((tab) => tab.id);

  it("opens every tool as a tab of its own with the last one opened in front", () => {
    let state = opened("files", "review");
    state = addUtilityTabState(state, "browser", "page-1");
    state = addUtilityTabState(state, "browser", "page-2");
    state = addUtilityTabState(state, "terminal", "shell-1");
    expect(order(state)).toEqual(["files", "review", "page-1", "page-2", "shell-1"]);
    expect(state.active).toBe("shell-1");
    expect(shownUtilityTabIds(state)).toEqual(["shell-1"]);

    const front = selectUtilityTabState(state, "page-1");
    expect(order(front)).toEqual(order(state));
    expect(shownUtilityTabIds(front)).toEqual(["page-1"]);
  });

  it("moves a tab to another place in the bar and keeps the one in front", () => {
    const state = opened("files", "review", "plan");
    const moved = moveUtilityTab(state, "plan", 0);
    expect(order(moved)).toEqual(["plan", "files", "review"]);
    expect(moved.active).toBe("plan");
    expect(order(moveUtilityTab(state, "files", 9))).toEqual(["review", "plan", "files"]);
    expect(moveUtilityTab(state, "review", 1)).toBe(state);
    expect(moveUtilityTab(state, "missing", 0)).toBe(state);
  });

  it("shows the tab in front when the tab in front closes, else the one before it", () => {
    const state = selectUtilityTabState(opened("files", "review", "plan"), "review");
    expect(closeUtilityTabState(state, "review").active).toBe("plan");
    expect(closeUtilityTabState(selectUtilityTabState(state, "plan"), "plan").active).toBe(
      "review",
    );
    expect(closeUtilityTabState(state, "files").active).toBe("review");
  });

  it("splits the panel in two with one tab on each side", () => {
    const state = opened("files", "review", "plan");
    const split = showUtilityTabBeside(selectUtilityTabState(state, "files"), "plan");
    expect(split.split).toEqual({ start: "files", end: "plan", share: 0.5 });
    expect(split.active).toBe("plan");
    expect(shownUtilityTabIds(split)).toEqual(["files", "plan"]);
    expect(order(split)).toEqual(order(state));

    // The tab in front goes to the other side; the one before it takes its place.
    const fromFront = showUtilityTabBeside(state, "plan");
    expect(fromFront.split).toEqual({ start: "review", end: "plan", share: 0.5 });
  });

  it("shows a chosen tab on the side in front while the panel is split", () => {
    const split = showUtilityTabBeside(
      selectUtilityTabState(opened("files", "review", "plan"), "files"),
      "plan",
    );
    const chosen = selectUtilityTabState(split, "review");
    expect(chosen.split).toEqual({ start: "files", end: "review", share: 0.5 });
    expect(chosen.active).toBe("review");

    // A tab already on the other side comes to the front where it stands.
    const other = selectUtilityTabState(split, "files");
    expect(other.split).toEqual(split.split);
    expect(other.active).toBe("files");

    // Opened beside from its menu, a hidden tab takes the side not in front.
    const beside = showUtilityTabBeside(other, "review");
    expect(beside.split).toEqual({ start: "files", end: "review", share: 0.5 });
    expect(beside.active).toBe("review");
  });

  it("fills a closed side with its neighbour, and with none left shows one side alone", () => {
    const split = showUtilityTabBeside(
      selectUtilityTabState(opened("files", "review", "plan"), "files"),
      "plan",
    );
    const closed = closeUtilityTabState(split, "plan");
    expect(closed.split).toEqual({ start: "files", end: "review", share: 0.5 });
    expect(closed.active).toBe("review");

    const last = closeUtilityTabState(closed, "review");
    expect(last.split).toBeUndefined();
    expect(last.active).toBe("files");
    expect(order(last)).toEqual(["files"]);
  });

  it("shows one tab alone again and keeps every tab open", () => {
    const split = showUtilityTabBeside(
      selectUtilityTabState(opened("files", "review", "plan"), "files"),
      "plan",
    );
    const alone = showUtilityTabAlone(split, "files");
    expect(alone.split).toBeUndefined();
    expect(alone.active).toBe("files");
    expect(order(alone)).toEqual(order(split));
  });

  it("resizes the two sides with each keeping its floor", () => {
    const split = showUtilityTabBeside(opened("files", "plan"), "plan");
    expect(resizeUtilityTabSplit(split, 0.7).split?.share).toBe(0.7);
    expect(resizeUtilityTabSplit(split, 0.02).split?.share).toBe(MIN_DOCK_SPLIT_SHARE);
    expect(resizeUtilityTabSplit(split, 0.99).split?.share).toBe(1 - MIN_DOCK_SPLIT_SHARE);
    expect(resizeUtilityTabSplit(opened("files"), 0.7)).toEqual(opened("files"));
  });

  it("never splits a panel with one tab, and never puts Environment on a side", () => {
    const one = opened("files");
    expect(showUtilityTabBeside(one, "files")).toBe(one);
    const withEnvironment = opened("environment", "files");
    expect(showUtilityTabBeside(withEnvironment, "environment")).toBe(withEnvironment);
    expect(showUtilityTabBeside(withEnvironment, "files")).toBe(withEnvironment);
  });

  it("applies a change to the tabs on screen when the bottom panel holds one of them", () => {
    const stored = selectUtilityTabState(opened("files", "terminal", "plan"), "files");
    const panel = new Set<RightUtilityDockSurfaceId>(["terminal"]);
    const displayed = removeUtilityTabs(stored, panel);
    expect(order(displayed)).toEqual(["files", "plan"]);

    const split = changeDisplayedUtilityState(stored, displayed, (state) =>
      showUtilityTabBeside(state, "plan"),
    );
    expect(order(split)).toEqual(["files", "terminal", "plan"]);
    expect(shownUtilityTabIds(removeUtilityTabs(split, panel))).toEqual(["files", "plan"]);

    const closed = changeDisplayedUtilityState(stored, displayed, (state) =>
      closeUtilityTabState(state, "files"),
    );
    expect(order(closed)).toEqual(["terminal", "plan"]);
    expect(changeDisplayedUtilityState(stored, displayed, (state) => state)).toBe(stored);
  });

  it("keeps the split through a stored round trip and never stores one for the bottom panel", () => {
    const localStorage = memoryStorage();
    const key = threadUtilityDockKey("code", "thread-a");
    const split = showUtilityTabBeside(opened("files", "review", "plan"), "files");
    writeUtilityDockPresentation({ localStorage }, "window-a", {
      open: true,
      threads: new Map([[key, split]]),
    });
    const read = readUtilityDockPresentation({ localStorage }, "window-a").threads;
    expect(threadUtilityDockState(read, key)).toEqual(split);

    writeBottomPanelToolPresentation({ localStorage }, "window-a", new Map([[key, split]]));
    const bottom = threadUtilityDockState(
      readBottomPanelToolPresentation({ localStorage }, "window-a"),
      key,
    );
    expect(bottom.split).toBeUndefined();
    expect(withoutSplit(split).split).toBeUndefined();
  });

  it("keeps a GitLab tab active in a split saved before tabs distinguished forges", () => {
    const projectId = "00000000-0000-4000-8000-000000000001";
    const legacy = `pull-request:${projectId}:acme/app#12`;
    const current = `pull-request:${projectId}:acme/app!12`;
    const pullRequest = {
      projectId,
      forge: "gitlab",
      repositoryOwner: "acme",
      repositoryName: "app",
      number: 12,
    };
    const read = readStored({
      tabs: [{ id: legacy, surface: "pull-request", pullRequest }, "files"],
      active: legacy,
      split: { start: legacy, end: "files", share: 0.5 },
    });
    expect(read.active).toBe(current);
    expect(read.split).toEqual({ start: current, end: "files", share: 0.5 });
  });

  it("opens a stored layout of columns as tabs, none lost", () => {
    const pageId = "00000000-0000-4000-8000-000000000001";
    const shellId = "00000000-0000-4000-8000-000000000002";
    const read = readStored({
      tabs: [
        { id: "files", surface: "files" },
        { id: "plan", surface: "plan" },
        { id: "review", surface: "review" },
        { id: pageId, surface: "browser" },
        { id: shellId, surface: "terminal" },
        { id: "artifacts", surface: "artifacts" },
      ],
      active: "review",
      // Files over Plan beside Review; the Browser and the Terminal were cards,
      // Artifacts open but hidden.
      layout: {
        columns: [
          {
            share: 0.6,
            tiles: [
              { tabId: "files", share: 0.5 },
              { tabId: "plan", share: 0.5 },
            ],
          },
          { share: 0.4, tiles: [{ tabId: "review", share: 1 }] },
        ],
      },
      minimised: [pageId, shellId],
      minimisedPlaces: [{ surface: "browser", column: 0, row: 1, alone: false }],
      lastBrowser: pageId,
    });
    expect(read).toEqual({
      tabs: [
        { id: "files", surface: "files" },
        { id: "plan", surface: "plan" },
        { id: "review", surface: "review" },
        { id: pageId, surface: "browser" },
        { id: shellId, surface: "terminal" },
        { id: "artifacts", surface: "artifacts" },
      ],
      active: "review",
      // The two columns stay side by side: the tool in front and the top of the other.
      split: { start: "files", end: "review", share: 0.6 },
    });
  });

  it("opens a stored record whose tools were all cards with the last tab in front", () => {
    const pageId = "00000000-0000-4000-8000-000000000001";
    const read = readStored({
      tabs: [
        { id: "files", surface: "files" },
        { id: pageId, surface: "browser" },
      ],
      minimised: [pageId],
    });
    expect(read).toEqual({
      tabs: [
        { id: "files", surface: "files" },
        { id: pageId, surface: "browser" },
      ],
      active: pageId,
    });
  });

  it("reads a stored split as untrusted", () => {
    const tabs = ["files", "review", "plan"].map((id) => ({ id, surface: id }));
    expect(readStored({ tabs, active: "plan", split: { start: "files", end: "plan" } })).toEqual({
      tabs: tabs.map((tab) => ({ ...tab })),
      active: "plan",
      split: { start: "files", end: "plan", share: 0.5 },
    });
    // A side that is not open, both sides the same tab, or the tab in front on
    // neither side: the panel shows the tab in front alone.
    for (const split of [
      { start: "files", end: "gone", share: 0.5 },
      { start: "plan", end: "plan", share: 0.5 },
      { start: "files", end: "review", share: 0.5 },
    ]) {
      expect(readStored({ tabs, active: "plan", split }).split).toBeUndefined();
    }
  });

  it("migrates a persisted Canvas dock tab and layout into Artifacts cleanly", () => {
    const read = readStored({
      tabs: ["files", { id: "canvas", surface: "canvas" }],
      active: "canvas",
      layout: {
        columns: [
          { share: 0.5, tiles: [{ tabId: "files", share: 1 }] },
          { share: 0.5, tiles: [{ tabId: "canvas", share: 1 }] },
        ],
      },
    });
    expect(read.active).toBe("artifacts");
    expect(read.tabs.map((tab) => tab.surface)).toEqual(["files", "artifacts"]);
    expect(shownUtilityTabIds(read)).toEqual(["files", "artifacts"]);
  });
});

function memoryStorage(): Storage {
  const storage = new Map<string, string>();
  return {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value);
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
  } as unknown as Storage;
}

describe("the Browser's pages under one Browser tab", () => {
  const [one, two, three] = [1, 2, 3].map((n) => `10000000-0000-4000-8000-00000000000${n}`) as [
    string,
    string,
    string,
  ];
  const page = (id: string) => ({ id, surface: "browser" as const });
  const order = (state: ThreadUtilityDockState) => state.tabs.map((tab) => tab.id);
  function readStored(record: Readonly<Record<string, unknown>>) {
    const localStorage = memoryStorage();
    const key = threadUtilityDockKey("code", "thread-a");
    localStorage.setItem(
      "octant.shell.utility-dock.window-a.v1",
      JSON.stringify({ open: true, threads: { [key]: record } }),
    );
    return threadUtilityDockState(
      readUtilityDockPresentation({ localStorage }, "window-a").threads,
      key,
    );
  }

  it("keeps every Browser page behind one Browser at its first page's place in a stored layout", () => {
    const stored = readStored({
      tabs: [
        page(one),
        { id: "files", surface: "files" },
        page(two),
        { id: "plan", surface: "plan" },
      ],
      active: "files",
    });
    expect(order(stored)).toEqual([one, two, "files", "plan"]);
    expect(stored.active).toBe("files");
    expect(browserPageOf(stored)).toBe(two);
  });

  it("brings back the page that was in front when the Browser returns to front", () => {
    let state: ThreadUtilityDockState = { tabs: [] };
    state = addUtilityTabState(state, "browser", one);
    state = addUtilityTabState(state, "browser", two);
    state = addUtilityTabState(state, "terminal", "10000000-0000-4000-8000-000000000009");
    state = selectUtilityTabState(state, one);
    state = selectUtilityTabState(state, "10000000-0000-4000-8000-000000000009");
    expect(browserPageOf(state)).toBe(one);
    expect(state.active).toBe("10000000-0000-4000-8000-000000000009");

    const restored = readStored(JSON.parse(JSON.stringify(state)));
    expect(browserPageOf(restored)).toBe(one);
    expect(browserPageOf(selectUtilityTabState(restored, browserPageOf(restored) ?? ""))).toBe(one);
    expect(selectUtilityTabState(restored, one).active).toBe(one);
  });

  it("keeps the remembered page when the other side of a split closes", () => {
    const state: ThreadUtilityDockState = {
      tabs: [
        page(one),
        page(two),
        { id: "files", surface: "files" },
        { id: "terminal", surface: "terminal" },
      ],
      active: "files",
      split: { start: "files", end: "terminal", share: 0.5 },
      browserPage: one,
    };
    const closed = closeUtilityTabState(state, "terminal");
    expect(closed.split?.end).toBe(one);
    expect(browserPageOf(closed)).toBe(one);
  });

  it("keeps the remembered page when Environment is chosen over a split", () => {
    const state: ThreadUtilityDockState = {
      tabs: [
        page(one),
        page(two),
        { id: "files", surface: "files" },
        { id: "terminal", surface: "terminal" },
        { id: "environment", surface: "environment" },
      ],
      active: "files",
      split: { start: "files", end: "terminal", share: 0.5 },
      browserPage: one,
    };
    const chosen = selectUtilityTabState(state, "environment");
    expect(chosen.active).toBe("environment");
    expect(chosen.split).toBeUndefined();
    expect(browserPageOf(chosen)).toBe(one);
  });

  it("keeps the Browser on its side of a split when its page closes while another page remains", () => {
    const state: ThreadUtilityDockState = {
      tabs: [
        page(one),
        page(two),
        { id: "terminal", surface: "terminal" },
        { id: "files", surface: "files" },
      ],
      active: two,
      split: { start: two, end: "terminal", share: 0.5 },
    };
    const closed = closeUtilityTabState(state, two);
    expect(closed.split).toEqual({ start: one, end: "terminal", share: 0.5 });
    expect(closed.active).toBe(one);
  });

  it("puts the remembered page on the Browser's side when its page in the split closes", () => {
    const three = "10000000-0000-4000-8000-000000000003";
    const state: ThreadUtilityDockState = {
      tabs: [
        page(one),
        page(two),
        page(three),
        { id: "terminal", surface: "terminal" },
        { id: "files", surface: "files" },
      ],
      active: two,
      split: { start: two, end: "terminal", share: 0.5 },
      browserPage: three,
    };
    const closed = closeUtilityTabState(state, two);
    expect(closed.split).toEqual({ start: three, end: "terminal", share: 0.5 });
  });

  it("opens a new page at the end of the Browser's pages, in front", () => {
    let state: ThreadUtilityDockState = { tabs: [] };
    state = addUtilityTabState(state, "browser", one);
    state = addUtilityTabState(state, "terminal", "shell-1");
    state = addUtilityTabState(state, "browser", two);
    expect(order(state)).toEqual([one, two, "shell-1"]);
    expect(state.active).toBe(two);
    expect(browserPageOf(state)).toBe(two);
  });

  it("moves every page together when the Browser tab moves", () => {
    let state: ThreadUtilityDockState = { tabs: [] };
    state = addUtilityTabState(state, "browser", one);
    state = addUtilityTabState(state, "browser", two);
    state = addUtilityTabState(state, "terminal", "shell-1");
    state = addUtilityTabState(state, "terminal", "shell-2");
    expect(order(moveBarEntry(state, two, "shell-2", true))).toEqual([
      "shell-1",
      "shell-2",
      one,
      two,
    ]);
    expect(order(moveBarEntry(state, "shell-2", one, false))).toEqual([
      "shell-2",
      one,
      two,
      "shell-1",
    ]);
    expect(moveBarEntry(state, one, two, true)).toBe(state);
    expect(moveBarEntry(state, "shell-1", "shell-2", false)).toBe(state);
  });

  it("never splits the panel between two pages", () => {
    const stored = readStored({
      tabs: [page(one), page(two), { id: "files", surface: "files" }],
      active: two,
      split: { start: one, end: two, share: 0.5 },
    });
    expect(stored.split).toBeUndefined();
    expect(shownUtilityTabIds(stored)).toEqual([two]);

    let state: ThreadUtilityDockState = { tabs: [] };
    state = addUtilityTabState(state, "browser", one);
    state = addUtilityTabState(state, "browser", two);
    state = addUtilityTabState(state, "files", "files");
    state = selectUtilityTabState(state, one);
    const beside = showUtilityTabBeside(state, two);
    expect(beside.split).toEqual({ start: "files", end: two, share: 0.5 });
    // Another page beside a page is refused.
    const side = showUtilityTabBeside(selectUtilityTabState(state, "files"), one);
    expect(showUtilityTabBeside(side, two)).toBe(side);
  });

  it("replaces the page on a side when another page is chosen while the Browser is a side", () => {
    let state: ThreadUtilityDockState = { tabs: [] };
    state = addUtilityTabState(state, "browser", one);
    state = addUtilityTabState(state, "browser", two);
    state = addUtilityTabState(state, "files", "files");
    state = showUtilityTabBeside(selectUtilityTabState(state, "files"), one);
    expect(state.split).toEqual({ start: "files", end: one, share: 0.5 });
    // Files is in front of the pair, and the page still takes the page's side.
    const chosen = selectUtilityTabState(selectUtilityTabState(state, "files"), two);
    expect(chosen.split).toEqual({ start: "files", end: two, share: 0.5 });
    expect(chosen.active).toBe(two);
    expect(shownUtilityTabIds(chosen)).toEqual(["files", two]);
  });

  it("closes a page in front into a page beside it, and the last page into the next tool", () => {
    let state: ThreadUtilityDockState = { tabs: [] };
    state = addUtilityTabState(state, "browser", one);
    state = addUtilityTabState(state, "browser", two);
    state = addUtilityTabState(state, "files", "files");
    state = selectUtilityTabState(state, one);
    const closed = closeUtilityTabState(state, one);
    expect(closed.active).toBe(two);
    expect(closeUtilityTabState(closed, two).active).toBe("files");
    expect(order(closeUtilityTabState(closeUtilityTabState(closed, two), "files"))).toEqual([]);
  });

  it("keeps the remembered page through a stored round trip", () => {
    let state: ThreadUtilityDockState = { tabs: [] };
    state = addUtilityTabState(state, "browser", one);
    state = addUtilityTabState(state, "browser", two);
    state = addUtilityTabState(state, "browser", three);
    state = addUtilityTabState(state, "files", "files");
    state = selectUtilityTabState(selectUtilityTabState(state, two), "files");
    const restored = readStored(JSON.parse(JSON.stringify(state)));
    expect(restored).toEqual(state);
    expect(restored.browserPage).toBe(two);
  });
});

describe("two of the Browser's pages side by side", () => {
  const one = "00000000-0000-4000-8000-000000000001";
  const two = "00000000-0000-4000-8000-000000000002";
  const three = "00000000-0000-4000-8000-000000000003";
  function panel(front: string): ThreadUtilityDockState {
    let state: ThreadUtilityDockState = { tabs: [] };
    for (const id of [one, two, three]) state = addUtilityTabState(state, "browser", id);
    state = addUtilityTabState(state, "files", "files");
    return selectUtilityTabState(state, front);
  }

  it("shows the page in front beside another, in the row's order", () => {
    expect(shownUtilityTabIds(showPagesSideBySide(panel(one), two))).toEqual([one, two]);
    const last = showPagesSideBySide(panel(three), two);
    expect(last.active).toBe(three);
    expect(shownUtilityTabIds(last)).toEqual([two, three]);
  });

  it("is refused with one page, with a tool in front and beside another tool", () => {
    const single = addUtilityTabState({ tabs: [] }, "browser", one);
    expect(showPagesSideBySide(single, one)).toBe(single);
    const files = panel("files");
    expect(showPagesSideBySide(files, one)).toBe(files);
    const split = showUtilityTabBeside(panel(one), "files");
    expect(showPagesSideBySide(split, two)).toBe(split);
  });

  it("puts a third page, and a new one, in the place of the page in front", () => {
    const pair = showPagesSideBySide(panel(one), two);
    expect(shownUtilityTabIds(selectUtilityTabState(pair, three))).toEqual([three, two]);
    const other = selectUtilityTabState(pair, two);
    expect(shownUtilityTabIds(other)).toEqual([one, two]);
    const four = "00000000-0000-4000-8000-000000000004";
    expect(shownUtilityTabIds(addUtilityTabState(other, "browser", four))).toEqual([one, four]);
  });

  it("waits while another tool is in front or beside the Browser, and comes back", () => {
    const pair = selectUtilityTabState(showPagesSideBySide(panel(one), two), two);
    const files = selectUtilityTabState(pair, "files");
    expect(shownUtilityTabIds(files)).toEqual(["files"]);
    expect(browserPageOf(files)).toBe(two);
    expect(shownUtilityTabIds(selectUtilityTabState(files, two))).toEqual([one, two]);
    const split = showUtilityTabBeside(pair, "files");
    expect(shownUtilityTabIds(split)).toEqual([two, "files"]);
    expect(shownUtilityTabIds(showUtilityTabAlone(split, two))).toEqual([one, two]);
  });

  it("ends when a page of it closes, and the other page is shown alone", () => {
    const pair = showPagesSideBySide(panel(one), two);
    const closed = closeUtilityTabState(pair, one);
    expect(closed.pagePair).toBeUndefined();
    expect(shownUtilityTabIds(closed)).toEqual([two]);
    // The page that stood beside comes to the front, not the row's neighbour.
    const apart = selectUtilityTabState(pair, three);
    expect(closeUtilityTabState(apart, three).active).toBe(two);
    const alone = showPageAlone(pair);
    expect(shownUtilityTabIds(alone)).toEqual([one]);
    expect(alone.tabs).toBe(pair.tabs);
  });

  it("keeps its line and itself through a stored round trip, and reads no broken pair", () => {
    const pair = resizeUtilityTabSplit(showPagesSideBySide(panel(one), two), 0.4);
    expect(pair.pagePair).toEqual({ start: one, end: two, share: 0.4 });
    expect(readStored(JSON.parse(JSON.stringify(pair)))).toEqual(pair);
    const broken = readStored({
      tabs: [
        { id: one, surface: "browser" },
        { id: "files", surface: "files" },
      ],
      active: one,
      pagePair: { start: one, end: "files", share: 0.5 },
    });
    expect(broken.pagePair).toBeUndefined();
    expect(withoutSplit(pair).pagePair).toBeUndefined();
  });
});

describe("a Browser session announced for a thread whose dock already shows it", () => {
  const page = { id: "page-1", surface: "browser", browserContextId: "context-1" } as const;

  it("is held when the page the person opened is the session announced", () => {
    // Opening a local server from a Browser tab binds that tab to its page,
    // and the page is then announced like an agent's session.
    expect(announcedBrowserSessionsHeld({ tabs: [page], active: "page-1" }, ["context-1"])).toBe(
      true,
    );
  });

  it("is not held for a session no tab is bound to, so the shared Browser tab opens for it", () => {
    expect(announcedBrowserSessionsHeld({ tabs: [page], active: "page-1" }, ["context-2"])).toBe(
      false,
    );
    expect(
      announcedBrowserSessionsHeld({ tabs: [page], active: "page-1" }, ["context-1", "context-2"]),
    ).toBe(false);
    // A tab not yet bound to a page holds nothing.
    expect(
      announcedBrowserSessionsHeld({ tabs: [{ id: "new", surface: "browser" }] }, ["context-1"]),
    ).toBe(false);
  });

  it("is not held when the announcement names no session", () => {
    expect(announcedBrowserSessionsHeld({ tabs: [page] }, undefined)).toBe(false);
    expect(announcedBrowserSessionsHeld({ tabs: [page] }, [])).toBe(false);
  });
});

describe("pull request side-panel tabs", () => {
  const pr1 = {
    projectId: "00000000-0000-4000-8000-000000000001" as never,
    repositoryOwner: "Ogard-Labs",
    repositoryName: "octant",
    number: 3101,
  };
  const pr2 = { ...pr1, number: 3102 };

  it("opens a merge request separately from a pull request with the same path and number", () => {
    const gitlab = { ...pr1, forge: "gitlab" as const };
    const first = openPullRequestUtilityTabState({ tabs: [] }, pr1);
    const both = openPullRequestUtilityTabState(first, gitlab);
    expect(both.tabs.map((tab) => tab.pullRequest)).toEqual([pr1, gitlab]);
    expect(both.active).toBe(pullRequestUtilityTabId(gitlab));
  });

  it("opens each pull request in its own tab without replacing Review, focuses it again, and persists safely", () => {
    let state: ThreadUtilityDockState = openUtilityTabState({ tabs: [] }, "review");
    state = openPullRequestUtilityTabState(state, pr1, "First PR");
    state = openPullRequestUtilityTabState(state, pr2, "Second PR");
    expect(state.tabs.map((tab) => tab.surface)).toEqual([
      "review",
      "pull-request",
      "pull-request",
    ]);
    expect(state.active).toBe(pullRequestUtilityTabId(pr2));

    // Re-opening PR 1 focuses its existing tab rather than adding a duplicate.
    const refocused = openPullRequestUtilityTabState(state, pr1);
    expect(refocused.tabs).toHaveLength(3);
    expect(refocused.active).toBe(pullRequestUtilityTabId(pr1));

    // Persistence round-trip keeps valid pull request tabs and drops malformed ones.
    const localStorage = memoryStorage();
    const key = threadUtilityDockKey("code", "thread-pr");
    const states = openThreadPullRequestUtilityTab(new Map(), key, pr1, "First PR");
    writeUtilityDockPresentation({ localStorage }, "window-pr", { open: true, threads: states });
    const restored = readUtilityDockPresentation({ localStorage }, "window-pr");
    expect(threadUtilityDockState(restored.threads, key)).toEqual({
      tabs: [
        {
          id: pullRequestUtilityTabId(pr1),
          surface: "pull-request",
          pullRequest: pr1,
          pullRequestTitle: "First PR",
        },
      ],
      active: pullRequestUtilityTabId(pr1),
    });
  });

  it("restores a GitLab merge request's tab with its forge and nested namespace", () => {
    const mergeRequest = {
      ...pr1,
      forge: "gitlab" as const,
      repositoryOwner: "acme/platform",
      repositoryName: "app",
      number: 12,
    };
    const localStorage = memoryStorage();
    const key = threadUtilityDockKey("code", "thread-mr");
    const states = openThreadPullRequestUtilityTab(new Map(), key, mergeRequest, "Read MRs");
    writeUtilityDockPresentation({ localStorage }, "window-mr", { open: true, threads: states });
    const restored = readUtilityDockPresentation({ localStorage }, "window-mr");
    expect(threadUtilityDockState(restored.threads, key).tabs).toEqual([
      {
        id: pullRequestUtilityTabId(mergeRequest),
        surface: "pull-request",
        pullRequest: mergeRequest,
        pullRequestTitle: "Read MRs",
      },
    ]);
  });
});
