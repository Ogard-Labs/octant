import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler, createElement, type ComponentType } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  chats,
  client,
  checkoutShellBootstrap,
  codes,
  checkoutThreadRows,
  checkoutThreadId,
  deferred,
  projectWindowCapability,
  projects,
  providers,
  windowId,
} from "./App.test-fixtures";
import { MACHINE_CHANGE_COALESCE_MS } from "./polling/useMachineChangeFeed";

/**
 * Commits per surface, counted by a `Profiler` wrapped around each surface's
 * module export. A surface that re-rendered in a commit counts once for that
 * commit; a surface whose container bailed out does not appear in it. A
 * Profiler also fires for its descendants, so the pane region (which holds
 * the transcript and the Environment card) counts the commits of both, and
 * `threadPaneAlone` those where neither of them drew. The pane header and the
 * dock's open tool are siblings of the transcript and count only their own.
 */
const commits = vi.hoisted(() => ({
  shell: 0,
  sidebar: 0,
  chrome: 0,
  readers: 0,
  threadPane: 0,
  threadPaneAlone: 0,
  paneHeader: 0,
  environmentCard: 0,
  transcript: 0,
  dock: 0,
  dockTool: 0,
}));

type Region = keyof typeof commits;

/** When each region last committed: one commit's Profilers share its time, inner ones first. */
const committedAt = new Map<Region, number>();

function profiled<P extends object>(Surface: ComponentType<P>, region: Region): ComponentType<P> {
  return function ProfiledSurface(props: P) {
    return createElement(
      Profiler,
      {
        id: region,
        onRender: (_id, _phase, _actual, _base, _start, commitTime) => {
          commits[region] += 1;
          committedAt.set(region, commitTime);
          if (
            region === "threadPane" &&
            committedAt.get("transcript") !== commitTime &&
            committedAt.get("environmentCard") !== commitTime
          ) {
            commits.threadPaneAlone += 1;
          }
        },
      },
      createElement(Surface, props),
    );
  };
}

vi.mock("./shell/ShellSidebar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./shell/ShellSidebar")>();
  return { ...actual, ShellSidebar: profiled(actual.ShellSidebar, "sidebar") };
});
vi.mock("./shell/WindowChrome", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./shell/WindowChrome")>();
  return { ...actual, WindowChrome: profiled(actual.WindowChrome, "chrome") };
});
vi.mock("./shell/WindowControls", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./shell/WindowControls")>();
  return { ...actual, WindowControls: profiled(actual.WindowControls, "chrome") };
});
vi.mock("./shell/WorkspaceRailLayers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./shell/WorkspaceRailLayers")>();
  return {
    ...actual,
    WorkspaceRailLayers: profiled(actual.WorkspaceRailLayers, "readers"),
  };
});
vi.mock("./shell/WorkspaceView", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./shell/WorkspaceView")>();
  return { ...actual, WorkspaceView: profiled(actual.WorkspaceView, "threadPane") };
});
vi.mock("./checkout/CheckoutWorkspace", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./checkout/CheckoutWorkspace")>();
  return {
    ...actual,
    CheckoutWorkspace: profiled(actual.CheckoutWorkspace, "transcript"),
  };
});
vi.mock("./environment/ThreadEnvironmentPanel", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./environment/ThreadEnvironmentPanel")>();
  return {
    ...actual,
    ThreadEnvironmentPanel: profiled(actual.ThreadEnvironmentPanel, "environmentCard"),
  };
});
vi.mock("./shell/RightUtilityDock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./shell/RightUtilityDock")>();
  return { ...actual, RightUtilityDock: profiled(actual.RightUtilityDock, "dock") };
});
vi.mock("./shell/EnvironmentMark", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./shell/EnvironmentMark")>();
  return { ...actual, EnvironmentMark: profiled(actual.EnvironmentMark, "paneHeader") };
});
vi.mock("./dockModules/EnvironmentModule", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./dockModules/EnvironmentModule")>();
  return { ...actual, default: profiled(actual.default, "dockTool") };
});

/**
 * The Machine change feed, driven by the test. `notify` delivers one frame to
 * the window's subscription; with nothing notified the stream idles.
 */
const machineFeed = vi.hoisted(() => {
  const waiting: Array<(topics: ReadonlyArray<string>) => void> = [];
  const backlog: Array<ReadonlyArray<string>> = [];
  return {
    notify(...topics: ReadonlyArray<string>) {
      const next = waiting.shift();
      if (next === undefined) backlog.push(topics);
      else next(topics);
    },
    next(signal: AbortSignal): Promise<ReadonlyArray<string> | undefined> {
      const queued = backlog.shift();
      if (queued !== undefined) return Promise.resolve(queued);
      return new Promise((resolve) => {
        waiting.push(resolve);
        // A closed window's subscription must not take the next window's frame.
        signal.addEventListener(
          "abort",
          () => {
            const index = waiting.indexOf(resolve);
            if (index !== -1) waiting.splice(index, 1);
            resolve(undefined);
          },
          { once: true },
        );
      });
    },
  };
});
vi.mock("@octant/client-runtime/machine-change-client", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@octant/client-runtime/machine-change-client")>();
  return {
    ...actual,
    createMachineChangeClient: () => ({
      subscribe: async function* (afterSequence: number, signal: AbortSignal) {
        let sequence = afterSequence;
        for (;;) {
          const topics = await machineFeed.next(signal);
          if (topics === undefined) return;
          sequence += 1;
          yield { kind: "changed", sequence, topics } as never;
        }
      },
    }),
  };
});

const STREAMED_EVENTS = 8;

/**
 * A Code client whose thread stream holds `STREAMED_EVENTS` thread updates
 * until released, then delivers them as one burst. Each accepted frame makes
 * the thread's controller re-read the thread and its conversation, which is
 * the fan-out a streaming turn produces in the shell.
 */
function streamingCodes() {
  const base = codes();
  const release = deferred<void>();
  let lastSequence = 0;
  let subscriptions = 0;
  async function* idle(signal: AbortSignal): AsyncGenerator<never> {
    await new Promise<void>((resolve) => {
      if (signal.aborted) resolve();
      else signal.addEventListener("abort", () => resolve(), { once: true });
    });
  }
  async function* burst(signal: AbortSignal) {
    const listed = (await base.bootstrap()).threads[0];
    if (listed === undefined) throw new Error("The Code fixture listed no thread.");
    await release.promise;
    for (let sequence = 1; sequence <= STREAMED_EVENTS; sequence += 1) {
      // One task per event, as a host delivers them, so React commits each
      // event on its own instead of folding the burst into one render.
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (signal.aborted) return;
      lastSequence = sequence;
      yield {
        threadId: checkoutThreadId,
        sequence,
        event: {
          kind: "thread-updated",
          thread: { ...listed, version: sequence + 1, title: `Controller foundation ${sequence}` },
        },
      } as never;
    }
    yield* idle(signal);
  }
  const api: CheckoutThreadClient = {
    ...base,
    subscribe: vi.fn((_threadId, _cursor, signal: AbortSignal) => {
      subscriptions += 1;
      return subscriptions === 1 ? burst(signal) : idle(signal);
    }) as never,
    thread: vi.fn(async () => {
      const view = (await base.thread(checkoutThreadId)) as { readonly thread: unknown };
      return { ...view, lastSequence } as never;
    }),
  };
  return { api, release };
}

function snapshot(): Record<Region, number> {
  return { ...commits };
}

function perEvent(before: Record<Region, number>, after: Record<Region, number>) {
  const out: Record<string, number> = {};
  for (const region of Object.keys(commits) as ReadonlyArray<Region>) {
    out[region] = (after[region] - before[region]) / STREAMED_EVENTS;
  }
  return out;
}

/**
 * Waits until the first load has stopped drawing, so that none of it is counted
 * as the burst's. A busy worker needs longer than any fixed wait. The running
 * turn's clock redraws the transcript every second, and the pane region around
 * it, so only what is drawn beside the transcript has to be still.
 */
async function firstLoadSettled() {
  await act(() => vi.dynamicImportSettled());
  const beside = () => {
    const { shell: _shell, transcript, threadPane, ...others } = commits;
    return JSON.stringify([threadPane - transcript, others]);
  };
  let drawn = beside();
  let stillSince = performance.now();
  while (performance.now() - stillSince < 500) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 25)));
    if (beside() === drawn) continue;
    drawn = beside();
    stillSince = performance.now();
  }
}

describe("render fan-out of a streaming checkout turn", () => {
  it("commits only the transcript for a streamed event: not the sidebar, chrome, readers, pane header, dock or its open tool", async () => {
    const { api, release } = streamingCodes();
    render(
      <Profiler
        id="shell"
        onRender={() => {
          commits.shell += 1;
        }}
      >
        <App
          folderlessThreadClient={chats()}
          checkoutThreadClient={api}
          isNarrow={false}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(checkoutShellBootstrap())}
        />
      </Profiler>,
    );
    // The Code surface is a lazy chunk whose first load takes about a second
    // here, and over five seconds under the whole suite's load (2026-12-05).
    expect(
      await screen.findByRole("region", { name: "Thread conversation" }, { timeout: 15_000 }),
    ).toBeVisible();
    expect(
      await screen.findByRole("complementary", { name: "Side panel" }, { timeout: 5000 }),
    ).toBeVisible();
    // A tool that reads nothing of the thread, open in the dock: the dock
    // follows the thread only while a tool that shows the turn is open.
    const dock = screen.getByRole("complementary", { name: "Side panel" });
    // Environment's button is the thread's own, at the end of its header.
    await userEvent.click(screen.getByRole("button", { name: "Environment" }));
    await waitFor(() =>
      expect(document.querySelector("[data-octant-environment-dock]")).not.toBeNull(),
    );
    await waitFor(() => expect(api.subscribe).toHaveBeenCalled());
    await waitFor(() => expect(api.conversation).toHaveBeenCalled());
    await firstLoadSettled();
    const threadReadsBefore = vi.mocked(api.thread).mock.calls.length;
    const before = snapshot();

    release.resolve();
    await waitFor(() =>
      expect(vi.mocked(api.thread).mock.calls.length).toBeGreaterThanOrEqual(
        threadReadsBefore + STREAMED_EVENTS,
      ),
    );
    // The last frame's thread read is followed by its conversation read and
    // follow-up read; a short settle lets those commits land before counting.
    await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
    const after = snapshot();
    const fanOut = perEvent(before, after);
    console.info(`render fan-out per streamed event: ${JSON.stringify(fanOut)}`);

    expect(fanOut.shell).toBeGreaterThan(0);
    expect(fanOut.transcript).toBeGreaterThan(0);
    expect(fanOut.sidebar).toBe(0);
    expect(fanOut.chrome).toBe(0);
    expect(fanOut.readers).toBe(0);
    expect(fanOut.paneHeader).toBe(0);
    // The pane itself adds no commit of its own to those of what it holds.
    expect(fanOut.threadPaneAlone).toBe(0);
    // Each row of the Environment card reads the host for itself, so on a
    // loaded runner a first answer or two lands during the burst. The card
    // may not commit apart from the transcript for every event.
    expect((fanOut.threadPane ?? 0) - (fanOut.transcript ?? 0)).toBeLessThan(0.5);
    expect(fanOut.dock).toBe(0);
    expect(fanOut.dockTool).toBe(0);
  }, 30_000);
});

// The ceilings below were set over 1,500 listed threads (2026-12-14), when the
// sidebar still mounted every row and jsdom ran out of memory at 6,000.
const LISTED_THREADS = 1_500;
const SIDEBAR_HEIGHT = 640;
const ROW_HEIGHT = 28;
let restoreLayout: (() => void) | undefined;

/**
 * A long run of rows draws only those in view of the sidebar's scroller, and
 * jsdom lays nothing out: with no scroller and no heights it drew no row at
 * all. The scroller and each drawn row get the heights a window gives them.
 */
function layOutSidebar() {
  const scroller = document.createElement("style");
  scroller.textContent = "[data-octant-sidebar-content] { overflow-y: auto; }";
  document.head.append(scroller);
  // The virtualizer reads the scrollport's client size and each row's offset size.
  const viewport = vi
    .spyOn(HTMLElement.prototype, "clientHeight", "get")
    .mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-octant-sidebar-content") ? SIDEBAR_HEIGHT : 0;
    });
  const heights = vi
    .spyOn(HTMLElement.prototype, "offsetHeight", "get")
    .mockImplementation(function (this: HTMLElement) {
      return this.parentElement?.classList.contains("project-threads__virtual-list") === true
        ? ROW_HEIGHT
        : 0;
    });
  restoreLayout = () => {
    viewport.mockRestore();
    heights.mockRestore();
    scroller.remove();
  };
}

/**
 * Renders the shell with `LISTED_THREADS` rows across Code and Chat, with the
 * first checkout thread open, and returns the client whose navigation answer the
 * test changes between reads.
 */
async function renderOverListedThreads() {
  const base = codes();
  const folderlessThreadClient = chats();
  // The shared list also includes the one thread from chats().
  const rows = await checkoutThreadRows(base, LISTED_THREADS - 1);
  const listed = rows();
  let answer = listed.slice(0, 1);
  const api: CheckoutThreadClient = {
    ...base,
    navigation: vi.fn(async () => ({ threads: answer, activity: [] }) as never),
  };
  const initialTranscriptCommits = commits.transcript;
  // Mount and measure on the same clock. Rendering 1,500 rows on a busy worker
  // can otherwise let unrelated refresh timers fire during a single notice.
  vi.useFakeTimers();
  layOutSidebar();
  const { container } = render(
    <App
      folderlessThreadClient={folderlessThreadClient}
      checkoutThreadClient={api}
      isNarrow={false}
      launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
      projectClient={projects()}
      projectWindowCapability={projectWindowCapability}
      providerClient={providers()}
      shellClient={client(checkoutShellBootstrap())}
    />,
  );
  await vi.waitFor(() => expect(commits.transcript).toBeGreaterThan(initialTranscriptCommits), {
    timeout: 30_000,
  });
  expect(screen.getByRole("region", { name: "Thread conversation" })).toBeVisible();
  // Load the full list through the same feed as later changes. The first open
  // also mounts lazy content, which is outside the cost of updating a listed row.
  await act(() => vi.dynamicImportSettled());
  answer = listed;
  await readNavigationNotice(api);
  // Release the warm-up notice before measuring. The next notice reads immediately.
  // Advancing time after that read also counted the credential refresh in the pane.
  await act(async () => vi.advanceTimersByTimeAsync(MACHINE_CHANGE_COALESCE_MS));
  // The sidebar holds every listed thread and draws only the rows in view.
  const drawn = container.querySelectorAll("[data-octant-sidebar-content] [role='listitem']");
  expect(drawn.length).toBeGreaterThan(0);
  expect(drawn.length).toBeLessThan(LISTED_THREADS);
  expect(drawn[0]).toHaveAttribute("aria-setsize", String(LISTED_THREADS));
  expect(folderlessThreadClient.navigation).toHaveBeenCalledOnce();
  expect(folderlessThreadClient.bootstrap).not.toHaveBeenCalled();
  return {
    api,
    rows,
    answerWith(next: ReturnType<typeof rows>) {
      answer = next;
    },
  };
}

async function readNavigationNotice(api: CheckoutThreadClient) {
  const reads = vi.mocked(api.navigation).mock.calls.length;
  // The navigation read starts in an effect of the revision change. Waiting for
  // it inside the callback can block the very commit that starts the read.
  await act(async () => {
    machineFeed.notify("code-navigation");
  });
  expect(vi.mocked(api.navigation).mock.calls.length).toBeGreaterThan(reads);
}

async function commitsAfterOneNotice(api: CheckoutThreadClient) {
  const before = snapshot();
  await readNavigationNotice(api);
  const after = snapshot();
  return Object.fromEntries(
    (Object.keys(commits) as ReadonlyArray<Region>).map((region) => [
      region,
      after[region] - before[region],
    ]),
  ) as Record<Region, number>;
}

// These are ceilings measured on 2026-12-14, not goals: every App render
// re-renders the thread pane, because App passes it callbacks it creates
// inline, so a notice commits the open thread even when no row changed. The
// rule is the renderer budget's: a number goes up only by the maintainer's
// decision, and an improvement lowers the ceiling beside it.
describe(`render fan-out of a thread list change over ${LISTED_THREADS} listed threads`, () => {
  afterEach(() => {
    vi.useRealTimers();
    restoreLayout?.();
    restoreLayout = undefined;
  });

  it("leaves the sidebar, window chrome and readers uncommitted when a navigation read returns the rows it already holds", async () => {
    const { api, rows, answerWith } = await renderOverListedThreads();
    answerWith(rows());

    const fanOut = await commitsAfterOneNotice(api);

    expect(fanOut.sidebar).toBe(0);
    expect(fanOut.chrome).toBe(0);
    expect(fanOut.readers).toBe(0);
    expect(fanOut.dockTool).toBe(0);
    expect(fanOut.threadPane).toBeLessThanOrEqual(1);
    expect(fanOut.transcript).toBeLessThanOrEqual(1);
    expect(fanOut.paneHeader).toBeLessThanOrEqual(1);
    expect(fanOut.dock).toBeLessThanOrEqual(1);
  }, 90_000);

  it("commits the sidebar once when one listed thread changes, and not the window chrome or readers", async () => {
    const { api, rows, answerWith } = await renderOverListedThreads();
    answerWith(rows(1, { index: 1_200, title: "Renamed from elsewhere" }));

    const fanOut = await commitsAfterOneNotice(api);

    expect(fanOut.sidebar).toBe(1);
    expect(fanOut.chrome).toBe(0);
    expect(fanOut.readers).toBe(0);
    expect(fanOut.dockTool).toBe(0);
    expect(fanOut.threadPane).toBeLessThanOrEqual(5);
    expect(fanOut.transcript).toBeLessThanOrEqual(5);
    expect(fanOut.paneHeader).toBeLessThanOrEqual(2);
    expect(fanOut.dock).toBeLessThanOrEqual(2);
  }, 90_000);

  it("reads the list at most twice for twenty-eight changes inside one coalescing window", async () => {
    const { api } = await renderOverListedThreads();
    const reads = vi.mocked(api.navigation).mock.calls.length;

    await act(async () => {
      for (let change = 0; change < 28; change += 1) machineFeed.notify("code-navigation");
    });
    await act(async () => vi.advanceTimersByTimeAsync(600));

    // The first notice of a burst is read at once and the rest merge into one more read.
    expect(vi.mocked(api.navigation).mock.calls.length - reads).toBeGreaterThanOrEqual(1);
    expect(vi.mocked(api.navigation).mock.calls.length - reads).toBeLessThanOrEqual(2);
  }, 90_000);
});
