import type { AutomationClient } from "@octant/client-runtime";
import { decodeCanvasBlockId, decodeCanvasId } from "@octant/contracts/canvas";
import type { HomeCustomWidget } from "@octant/contracts/home-widgets";
import {
  MAX_HOME_CARDS,
  type HomeCardCustomization,
  type HomeSections,
} from "@octant/contracts/shell";
import { homeSectionsOf } from "@octant/domain/home-sections";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SurfaceLoading } from "../surface/SurfaceLoading";
import { codeBoardCard } from "../threadBoard/boardCards.test-fixtures";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import { homeGreeting } from "./homeCounts";
import {
  activityView,
  boardEntry,
  homeSources,
  listedThread,
  planUsage,
  pullRequest,
  pullRequestView,
  todayAt,
  turnsReport,
} from "./sections/HomeSectionsView.test-fixtures";
import type { HomeReadSources } from "./sections/reads/sources";
import { threadRestUndoStore } from "../app/threadRestUndoStore";
import { HomePage, type HomePageProps } from "./HomePage";

const UNARRANGED: HomeCardCustomization = { order: [], visibility: [] };

/** The page's title: the greeting for the hour the test runs in. */
const greeting = (name?: string) => homeGreeting(Date.now(), name);

/**
 * The page's own header, by the title given or as the page's only main heading.
 * The greeting would not do: the page greets by the real clock, also in a test
 * that moves `Date.now`.
 */
function pageHeader(title?: string): HTMLElement {
  const header = screen
    .getByRole("heading", { level: 1, ...(title === undefined ? {} : { name: title }) })
    .closest("header");
  if (header === null) throw new Error("Home has no header");
  return header;
}

function homePage(overrides: Partial<HomePageProps> = {}) {
  return (
    <HomePage
      counts={{ needYou: 0, working: 0, finished: 0 }}
      customization={UNARRANGED}
      onCustomizationChange={vi.fn()}
      onNewThread={vi.fn()}
      sources={homeSources()}
      {...overrides}
    />
  );
}

function renderHome(overrides: Partial<HomePageProps> = {}) {
  return render(homePage(overrides));
}

/** The sections drawn, in reading order: the main column, then the side column. */
function sectionOrder(): ReadonlyArray<string | undefined> {
  return [...document.querySelectorAll<HTMLElement>(".home-section[data-widget]")].map(
    (section) => section.dataset.widget,
  );
}

function sectionOf(widget: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`.home-section[data-widget="${widget}"]`);
  if (found === null) throw new Error(`Home draws no ${widget} section.`);
  return found;
}

const WEEK = { sharedRange: { kind: "this-week" }, source: "github", pins: [] } as const;

/** A finished thread the host's board has read, under `texts` newer ones it never lists. */
function finishedOnBoard(texts = 0): HomeReadSources {
  const card = codeBoardCard("01", "Task 1");
  const { board, finished } = homeSources();
  const newer = Array.from({ length: texts }, (_, index) => listedThread(index, {}, "chat"));
  const read = listedThread(texts + 1, { threadId: String(card.threadId), title: "Task 1" });
  return homeSources({
    finished: { ...finished, threads: [...newer, read] },
    board: { ...board, entries: [boardEntry(card)], readAt: Date.now() },
  });
}

describe("the Home page", () => {
  it("greets the person by their first name over one sentence of what the window counts", () => {
    renderHome({
      counts: { needYou: 2, working: 1, finished: 0 },
      displayName: "Ada Lovelace",
    });

    const page = screen.getByRole("region", { name: "Home" });
    expect(greeting("Ada Lovelace")).toMatch(/, Ada$/);
    expect(
      within(page).getByRole("heading", { level: 1, name: greeting("Ada Lovelace") }),
    ).toBeVisible();
    expect(
      within(pageHeader(greeting("Ada Lovelace"))).getByText(
        "Two threads need you and one is working.",
      ),
    ).toBeVisible();
  });

  it("is read and not written in: New thread is the way to write, before and after there is work", async () => {
    const user = userEvent.setup();
    const onNewThread = vi.fn();
    const { rerender } = renderHome({ onNewThread });
    await user.click(within(pageHeader()).getByRole("button", { name: "New thread" }));
    expect(onNewThread).toHaveBeenCalledOnce();
    expect(screen.queryByRole("textbox")).toBeNull();
    rerender(
      homePage({
        counts: { needYou: 0, working: 1, finished: 0 },
        onNewThread,
        sources: homeSources({
          workingNow: {
            ...homeSources().workingNow,
            threads: [listedThread(1, { activity: "working" })],
          },
        }),
      }),
    );
    expect(sectionOf("working-now")).toBeVisible();
    expect(within(pageHeader()).getByRole("button", { name: "New thread" })).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("says once what it will list when nothing waits, works or finished, over the drawn ground", async () => {
    const { container } = renderHome();
    await waitFor(() =>
      expect(within(pageHeader()).getByRole("button", { name: "Refresh Home" })).toHaveAttribute(
        "title",
        "Refresh Home · Updated just now",
      ),
    );
    expect(sectionOrder()).toEqual([]);
    const quiet = container.querySelector<HTMLElement>(".home-columns[data-quiet]");
    expect(within(quiet!).getByText("Nothing active right now")).toBeVisible();
    // Nothing is announced at zero, and no step is asked for on an empty day.
    expect(pageHeader()).not.toHaveTextContent(/\b0\b|\bNo threads?\b/);
    expect(container.querySelector(".home-note")).toBeNull();
  });

  it.each([
    { sidebar: "open", listedInSidebar: true },
    { sidebar: "closed", listedInSidebar: false },
  ])("says the same to everyone with the sidebar $sidebar", async ({ listedInSidebar }) => {
    renderHome({
      sources: homeSources({
        recentWork: { ...homeSources().recentWork, listedInSidebar },
      }),
    });
    expect(await screen.findByText("Nothing active right now")).toBeVisible();
    expect(screen.queryByText("Nothing here yet")).toBeNull();
  });

  it("puts what works first, then the day's and week's numbers and the limits beside it, in their period", async () => {
    const onCustomizationChange = vi.fn();
    const plan = planUsage([{ name: "Claude", windows: { five_hour: 0.6 } }]);
    render(
      <PlanUsageProvider client={plan.client} instances={plan.instances}>
        {homePage({
          counts: { needYou: 0, working: 1, finished: 0 },
          onCustomizationChange,
          sources: homeSources({
            workingNow: {
              ...homeSources().workingNow,
              threads: [listedThread(1, { activity: "working" })],
            },
            turns: {
              client: {
                diagnostics: async () =>
                  turnsReport([{ at: todayAt(9), stopReason: "end-of-turn" }]),
              },
            },
            activity: { choice: WEEK, read: async () => activityView(), onOpenThread: vi.fn() },
          }),
        })}
      </PlanUsageProvider>,
    );

    expect(await within(sectionOf("working-now")).findByText("Task 1")).toBeVisible();
    await waitFor(() => expect(sectionOrder()).toEqual(["working-now", "usage", "activity"]));
    await waitFor(() => expect(sectionOf("activity")).toHaveTextContent("1 turn today"));

    // The strip's period is chosen at its heading, beside the counts it is of.
    expect(within(pageHeader()).queryByRole("combobox")).toBeNull();
    await userEvent.click(
      within(sectionOf("activity")).getByRole("combobox", { name: "Activity timeframe" }),
    );
    await userEvent.click(await screen.findByRole("option", { name: "Today" }));
    expect(onCustomizationChange).toHaveBeenCalledWith(
      expect.objectContaining({
        activity: expect.objectContaining({ sharedRange: { kind: "today" } }),
      }),
    );
  });

  it("names no time while a read it waits on has not answered", () => {
    renderHome({
      sources: homeSources({
        pullRequests: {
          ...homeSources().pullRequests,
          load: () => new Promise(() => undefined),
        },
      }),
    });

    expect(
      within(pageHeader()).getByText(/^(Nothing needs you right now\.|One |Two )/),
    ).toBeVisible();
    expect(screen.queryByText(/Updated/)).toBeNull();
  });

  it("reads everything again on Refresh, the board with the rest", async () => {
    const load = vi.fn(homeSources().pullRequests.load);
    const reread = vi.fn();
    renderHome({
      sources: homeSources({
        pullRequests: { ...homeSources().pullRequests, load },
        board: { status: "ready", entries: [], reread, onOpenEntry: vi.fn() },
      }),
    });
    await waitFor(() => expect(load).toHaveBeenCalledOnce());
    await userEvent.click(within(pageHeader()).getByRole("button", { name: "Refresh Home" }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(reread).toHaveBeenCalledOnce();
  });

  it("says once in its head that a refresh failed, beside the age of the rows it kept", async () => {
    // The first answer came five minutes ago by the clock the header counts on.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() - 5.5 * 60_000);
    try {
      const load = vi
        .fn(homeSources().pullRequests.load)
        .mockResolvedValueOnce(pullRequestView([pullRequest(1)]))
        .mockRejectedValueOnce(new Error("offline"));
      renderHome({
        sources: homeSources({ pullRequests: { ...homeSources().pullRequests, load } }),
      });
      const said = () => within(pageHeader()).getByRole("status");
      const refresh = () => within(pageHeader()).getByRole("button", { name: "Refresh Home" });
      await waitFor(() =>
        expect(refresh()).toHaveAttribute("title", "Refresh Home · Updated 5m ago"),
      );

      clock.mockRestore();
      await userEvent.click(refresh());
      await waitFor(() => expect(said()).toHaveTextContent(/^Couldn't refresh · Updated 5m ago$/));
      expect(sectionOf("pull-requests")).toHaveTextContent("Pull request 1");
      expect(sectionOf("pull-requests")).not.toHaveTextContent(/could not/i);

      load.mockResolvedValue(pullRequestView([pullRequest(1), pullRequest(2)]));
      await userEvent.click(refresh());
      await waitFor(() => expect(said()).toBeEmptyDOMElement());
      expect(refresh()).toHaveAttribute("title", "Refresh Home · Updated just now");
      expect(sectionOf("pull-requests")).toHaveTextContent("Pull request 2");
    } finally {
      clock.mockRestore();
    }
  });

  describe("once the window was away for hours", () => {
    const visibility = () => vi.spyOn(document, "visibilityState", "get");
    let seen: ReturnType<typeof visibility>;
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      seen = visibility();
    });
    afterEach(() => {
      seen.mockRestore();
      vi.useRealTimers();
    });
    const show = async (state: DocumentVisibilityState) => {
      seen.mockReturnValue(state);
      await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    };
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    // The page's clock goes a minute at a time, so each wait ends well past the age it gives.
    const THREE_HOURS = 181.5 * 60_000;
    const TEN_MINUTES = 10.5 * 60_000;
    const refresh = () => screen.getByRole("button", { name: "Refresh Home" });
    const isNew = () =>
      waitFor(() => expect(refresh()).toHaveAttribute("title", "Refresh Home · Updated just now"));
    /** A refresh failed, and the head says how old what it left is. */
    const failedFrom = (ago: string) =>
      waitFor(() => {
        const said = screen.getByText(/^Couldn't refresh/);
        expect(said).toHaveTextContent(ago);
        expect(refresh().title).toBe(said.textContent?.replace("Couldn't refresh", "Refresh Home"));
      });
    const offline = new Error("offline");
    /** Home with pull requests and one section more, and what reads the two. */
    const withPullRequests = (
      other: string,
      sources: Partial<HomeReadSources>,
      customWidgets: HomeCardCustomization["customWidgets"] = [],
    ) => {
      const load = vi.fn(homeSources().pullRequests.load);
      const { pullRequests } = homeSources();
      renderHome({
        customization: {
          ...UNARRANGED,
          customWidgets,
          sections: [
            { id: "pull-requests", column: "main" },
            { id: other, column: "main" },
          ],
        },
        sources: homeSources({
          pullRequests: { ...pullRequests, load, refresh: () => load({ version: 1 }) },
          ...sources,
        }),
      });
      return load;
    };
    const routines = () => {
      const list = vi.fn(async () => ({ items: [] }));
      const client = { list } as unknown as AutomationClient;
      return { list, sources: { automations: { client, onOpen: vi.fn(), onOpenAll: vi.fn() } } };
    };
    /** A section the person made themselves. */
    const ownWidget = (widget: object) =>
      ({
        ...widget,
        id: "custom:own",
        title: "My own",
        icon: "gauge",
        sizes: ["small"],
        defaultSize: "small",
      }) as unknown as HomeCustomWidget;
    const OWN_COUNTS = { kind: "read", read: "activity" } as const;
    /** Home with pull requests and the person's own counts, and what reads the two. */
    const withOwnCounts = () => {
      const read = vi.fn(async () => activityView());
      const activity = { read, choice: WEEK, onOpenThread: vi.fn() };
      const load = withPullRequests("custom:own", { activity }, [ownWidget(OWN_COUNTS)]);
      return { load, read };
    };

    it("is as old as the oldest it shows when coming back reads only pull requests again", async () => {
      const { list, sources } = routines();
      const load = withPullRequests("routines-due-today", sources);
      await isNew();

      await show("hidden");
      await pass(THREE_HOURS);
      load.mockClear();
      await show("visible");
      await pass(61_000);
      expect(load).toHaveBeenCalled();
      expect(list).toHaveBeenCalledOnce();
      expect(refresh()).toHaveAttribute("title", "Refresh Home · Updated 3h ago");

      // A look that fails leaves the rows, and the page says from when they are.
      load.mockRejectedValue(offline);
      await show("hidden");
      await show("visible");
      await failedFrom("Updated 3h ago");
    });

    it("is no older than the rows a failed refresh left, whichever list failed before", async () => {
      const { list, sources } = routines();
      const load = withPullRequests("routines-due-today", sources);
      await isNew();

      await pass(THREE_HOURS);
      load.mockRejectedValueOnce(offline);
      fireEvent.click(refresh());
      await failedFrom("Updated 3h ago");

      // Now the pull requests come, and the routines kept are those of a while ago.
      await pass(TEN_MINUTES);
      list.mockRejectedValueOnce(offline);
      fireEvent.click(refresh());
      await failedFrom("Updated 10m ago");
    });

    it("is as old as the counts a refresh could not bring, and no older", async () => {
      const { load, read } = withOwnCounts();
      await isNew();

      await pass(THREE_HOURS);
      load.mockRejectedValueOnce(offline);
      fireEvent.click(refresh());
      await failedFrom("Updated 3h ago");

      // The counts came with that refresh, and only they are missing from the next.
      await pass(TEN_MINUTES);
      read.mockRejectedValue(offline);
      fireEvent.click(refresh());
      await failedFrom("Updated 10m ago");

      // They stay that old while the page asks again.
      read.mockReturnValue(new Promise(() => undefined));
      fireEvent.click(refresh());
      await pass(0);
      expect(refresh().title).toContain("Updated 10m ago");
    });

    it("is as old as the counts when nothing came, though coming back had read pull requests", async () => {
      const { load, read } = withOwnCounts();
      await isNew();

      await show("hidden");
      await pass(THREE_HOURS);
      await show("visible");
      await pass(6 * 60_000);
      load.mockRejectedValue(offline);
      read.mockRejectedValue(offline);
      fireEvent.click(refresh());
      await failedFrom("Updated 3h ago");
    });

    it("is as old as the board's last answer once the board fails by itself", async () => {
      const finished = finishedOnBoard();
      const home = (board: Partial<HomeReadSources["board"]>) =>
        homePage({ sources: { ...finished, board: { ...finished.board, ...board } } });
      const opened = Date.now();
      const { rerender } = render(home({ readAt: opened }));
      await isNew();

      await pass(THREE_HOURS);
      fireEvent.click(refresh());
      await isNew();
      const refreshed = Date.now();
      await pass(TEN_MINUTES);
      rerender(home({ status: "failed", readAt: refreshed }));
      await failedFrom("Updated 10m ago");

      // Had that refresh not brought the board either, its rows were still the first ones.
      rerender(home({ status: "failed", readAt: opened }));
      await failedFrom("Updated 3h ago");
    });

    it.each([
      ["counts of the person's own section", OWN_COUNTS],
      [
        "a block pinned from an artifact",
        {
          kind: "canvas-block",
          canvasId: decodeCanvasId("11111111-1111-4111-8111-111111111111"),
          blockId: decodeCanvasBlockId("volume"),
        },
      ],
    ] as const)("is as old as %s, which coming back does not read again", async (_, widget) => {
      const load = withPullRequests("custom:own", {}, [ownWidget(widget)]);
      await isNew();

      await show("hidden");
      await pass(THREE_HOURS);
      load.mockClear();
      await show("visible");
      await pass(61_000);
      expect(load).toHaveBeenCalled();
      expect(refresh()).toHaveAttribute("title", "Refresh Home · Updated 3h ago");

      fireEvent.click(refresh());
      await isNew();
    });
  });

  it.each([
    ["the first", 0],
    ["the last drawn", 4],
  ])("says it too when the host's board stops answering and %s row is its", async (_, texts) => {
    const finished = finishedOnBoard(texts);
    const home = (status: "ready" | "failed") =>
      homePage({ sources: { ...finished, board: { ...finished.board, status } } });
    const { rerender } = render(home("ready"));
    const said = () => within(pageHeader()).getByRole("status");
    const refresh = () => within(pageHeader()).getByRole("button", { name: "Refresh Home" });
    await waitFor(() =>
      expect(refresh()).toHaveAttribute("title", "Refresh Home · Updated just now"),
    );
    expect(said()).toBeEmptyDOMElement();

    rerender(home("failed"));
    await waitFor(() => expect(said()).toHaveTextContent(/^Couldn't refresh/));
    expect(sectionOf("finished")).toHaveTextContent("Task 1");

    rerender(home("ready"));
    await waitFor(() => expect(said()).toBeEmptyDOMElement());
  });

  it.each([
    ["nothing is there", homeSources()],
    [
      "a pull request is there",
      homeSources({
        pullRequests: {
          ...homeSources().pullRequests,
          load: async () => pullRequestView([pullRequest(1)]),
        },
      }),
    ],
    [
      "the sidebar lists the threads",
      homeSources({
        board: {
          ...homeSources().board,
          entries: [boardEntry(codeBoardCard("01", "Task 1"))],
          readAt: 0,
        },
        recentWork: { ...homeSources().recentWork, listedInSidebar: true },
      }),
    ],
    [
      "a finished text thread is there, which a board never lists",
      homeSources({
        board: { ...homeSources().board, readAt: 0 },
        finished: { ...homeSources().finished, threads: [listedThread(1, {}, "chat")] },
      }),
    ],
    ["its one row is past the five that are drawn", finishedOnBoard(5)],
  ])("says nothing of a board that fails with no rows of it on the page: %s", async (_, quiet) => {
    const home = (status: "ready" | "failed") =>
      homePage({ sources: { ...quiet, board: { ...quiet.board, status } } });
    const { rerender } = render(home("ready"));
    const refresh = () => within(pageHeader()).getByRole("button", { name: "Refresh Home" });
    await waitFor(() =>
      expect(refresh()).toHaveAttribute("title", "Refresh Home · Updated just now"),
    );
    rerender(home("failed"));
    await act(async () => undefined);
    expect(within(pageHeader()).getByRole("status")).toBeEmptyDOMElement();
  });

  it("leaves a read that never answered to its own section", async () => {
    renderHome({
      sources: homeSources({
        pullRequests: {
          ...homeSources().pullRequests,
          load: () => Promise.reject(new Error("offline")),
        },
      }),
    });
    expect(await screen.findByText(/could not read/i)).toBeVisible();
    expect(within(pageHeader()).getByRole("status")).not.toHaveTextContent("Couldn't refresh");
  });

  it("holds the outline's head for the one that opens: the greeting and the same sentence", () => {
    const counts = { needYou: 1, working: 0, finished: 0 };
    const outline = render(
      <SurfaceLoading
        counts={counts}
        displayName="Ada Lovelace"
        requests={1}
        sections={[{ id: "needs-you", rows: 1 }]}
        variant="home"
      />,
    );
    const head = (root: HTMLElement) => ({
      title: root.querySelector(".oct-page-title")?.textContent,
      detail: root.querySelector(".surface-header__detail")?.textContent,
    });
    const outlined = head(outline.container);
    outline.unmount();
    const page = renderHome({ counts, displayName: "Ada Lovelace" });
    expect(outlined.title).toBe(greeting("Ada Lovelace"));
    expect(outlined.detail).toBe("One thread needs you.");
    expect(head(page.container)).toEqual(outlined);
  });

  it("draws no Back, since the rail opens it", () => {
    renderHome();
    expect(within(pageHeader()).queryByRole("button", { name: /^Back/ })).toBeNull();
  });
});

const ARRANGED: HomeCardCustomization = {
  order: [],
  visibility: [],
  sections: [
    { id: "recent-work", column: "main" },
    { id: "new-issues", column: "main" },
    { id: "activity", column: "side" },
  ],
};

const FULL: HomeSections = Array.from({ length: MAX_HOME_CARDS }, (_, index) => ({
  id: `retired-${String(index)}`,
  column: "main" as const,
}));

/** The sections the last change stored. */
function storedSections(onCustomizationChange: ReturnType<typeof vi.fn>) {
  const last = onCustomizationChange.mock.lastCall?.[0] as HomeCardCustomization | undefined;
  return last?.sections;
}

function renderArranging(overrides: Partial<HomePageProps> = {}) {
  const onCustomizationChange = vi.fn();
  render(homePage({ customization: ARRANGED, onCustomizationChange, ...overrides }));
  return { onCustomizationChange, user: userEvent.setup() };
}

async function customize(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Customize Home" }));
}

async function moveSection(user: ReturnType<typeof userEvent.setup>, name: string, move: string) {
  await user.click(screen.getByRole("button", { name: `Arrange ${name}` }));
  await user.click(await screen.findByRole("menuitem", { name: move }));
}

async function openGallery(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name: "Add a widget" }));
  return screen.findByRole("dialog", { name: "Widgets" });
}

describe("arranging Home", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("arranges the same page, with every section standing, and leaves by Done", async () => {
    const { user } = renderArranging();
    expect(sectionOrder()).toEqual([]);
    await customize(user);

    expect(screen.getByRole("heading", { level: 1, name: "Customize Home" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Done" })).toHaveFocus();
    expect(sectionOrder()).toEqual(["recent-work", "new-issues", "activity"]);
    for (const name of ["Recent work", "New issues"]) {
      expect(screen.getByRole("button", { name: `Arrange ${name}` })).toBeVisible();
      const hide = screen.getByRole("button", { name: `Hide ${name}` });
      // The section is shown, so its eye is open; a crossed-out one says hidden.
      expect(hide.querySelector(".octant-icon-eye")).not.toBeNull();
    }

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("heading", { level: 1, name: greeting() })).toBeVisible();
    expect(screen.getByRole("button", { name: "Customize Home" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Add a widget" })).toBeNull();
    expect(sectionOrder()).toEqual([]);
  });

  it("stores each move and each hidden section as it happens", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);

    await moveSection(user, "New issues", "Move earlier");
    expect(sectionOrder()).toEqual(["new-issues", "recent-work", "activity"]);
    // A full line is written too: absent would keep a width stored before.
    expect(storedSections(onCustomizationChange)).toEqual([
      { id: "new-issues", column: "main", width: "full" },
      { id: "recent-work", column: "main", width: "full" },
      { id: "activity", column: "side" },
    ]);

    await moveSection(user, "New issues", "Move to the side column");
    expect(storedSections(onCustomizationChange)).toEqual([
      { id: "recent-work", column: "main", width: "full" },
      { id: "activity", column: "side" },
      { id: "new-issues", column: "side" },
    ]);
    // Focus goes with the section, so the next move starts from it.
    expect(screen.getByRole("button", { name: "Arrange New issues" })).toHaveFocus();
    await moveSection(user, "New issues", "Move to the main column");
    expect(sectionOrder()).toEqual(["recent-work", "new-issues", "activity"]);

    await user.click(screen.getByRole("button", { name: "Hide Recent work" }));
    expect(sectionOrder()).toEqual(["new-issues", "activity"]);
    // Back from the side column it is about the size it had there.
    expect(storedSections(onCustomizationChange)).toEqual([
      { id: "new-issues", column: "main", width: "quarter" },
      { id: "activity", column: "side" },
    ]);
    expect(screen.getByRole("button", { name: "Arrange New issues" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Hide New issues" }));
    expect(screen.getByRole("button", { name: "Add a widget" })).toHaveFocus();
  });

  it("offers only the moves a section can make", async () => {
    const { user } = renderArranging();
    await customize(user);
    await user.click(screen.getByRole("button", { name: "Arrange Recent work" }));
    expect(await screen.findByRole("menuitem", { name: "Move earlier" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("menuitem", { name: "Move later" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  type Place = readonly [x: number, y: number];

  /**
   * Gives Home the boxes the stylesheet does where a line holds so many sections: four tracks in the
   * main column, which starts at 100, and the side column from 1700. Lines are 100px high, with 20px
   * between any two sections. `alone` is what a line holds once nothing stands beside the main
   * column. An empty side column stands under it, and so does any on the narrowest page, where two
   * of its sections share a line.
   */
  function layOut(holds = 4, alone = holds) {
    const box = (x: number, y: number, width: number, height: number) =>
      DOMRect.fromRect({ x, y, width, height });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const column = this.closest(".home-columns__main, .home-columns__side");
      if (column === null) return box(0, 0, 0, 0);
      const side = column.matches(".home-columns__side");
      const empty = document.querySelector(".home-columns__side > [data-empty]") !== null;
      const under = side && (empty || alone === 1);
      const [start, top, track] = under ? [100, 1000, 400] : side ? [1700, 0, 100] : [100, 0, 400];
      if (this === column) return box(start, top, 4 * track, 1000);
      let at = 0;
      for (const part of column.querySelectorAll<HTMLElement>(":scope > *")) {
        const wanted = { half: 2, quarter: 1 }[part.dataset.width ?? ""] ?? 4;
        const tracks = under ? 2 : side ? 4 : Math.max(wanted, 4 / holds);
        const along = at % 4;
        if (along + tracks > 4) at += 4 - along;
        if (part.contains(this)) {
          const line = Math.floor(at / 4);
          return box(start + (at % 4) * track, top + line * 120, tracks * track - 20, 100);
        }
        at += tracks;
      }
      return box(0, 0, 0, 0);
    });
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
      const style = real(element, pseudo);
      if (element.closest(".home-columns__part") === null) return style;
      const read = style.getPropertyValue.bind(style);
      const said = new Map([
        ["--oct-home-line", String(holds)],
        ["--oct-home-line-alone", String(alone)],
      ]);
      style.getPropertyValue = (name) => said.get(name) ?? read(name);
      return style;
    });
  }

  /** A place over a section, so far along it. */
  function over(widget: string, along = 0.5): Place {
    const { left, top, width } = sectionOf(widget).getBoundingClientRect();
    return [left + width * along, top + 50];
  }

  /** Where a section's grip hangs: in the margin just before it. */
  const gripX = (widget: string) => over(widget, 0)[0] - 6;

  const columns = () => document.querySelector(".home-columns") as HTMLElement;

  /** What is marked as the place a section would land. */
  function marked(): string {
    const marks = [...document.querySelectorAll<HTMLElement>("[data-drop-target]")].map((part) =>
      part.matches(".home-columns__end")
        ? `${part.closest(".home-columns__side") === null ? "main" : "side"} end`
        : `${part.dataset.widget} ${part.dataset.dropTarget}`,
    );
    return marks.join(" and ") || "nothing";
  }

  /** Picks a section up by its grip and holds it over a place. Returns how to hold it elsewhere, or let go. */
  function pickUp(widget: string) {
    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    const send = (type: string, onto: Element, [clientX, clientY]: Place, into?: Element) => {
      const made = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        relatedTarget: into ?? null,
      });
      fireEvent(onto, Object.assign(made, { dataTransfer }));
    };
    const onPage = ([x, y]: Place) =>
      [...document.querySelectorAll(".home-section[data-widget], .home-columns__end")].find(
        (part) => {
          const box = part.getBoundingClientRect();
          return box.left <= x && x <= box.right && box.top <= y && y <= box.bottom;
        },
      ) ?? columns();
    send("dragstart", sectionOf(widget), [gripX(widget), over(widget)[1]]);
    return {
      hold: (place: Place) => {
        send("dragover", onPage(place), place);
        return marked();
      },
      leave: (from: Element, into: Element) => send("dragleave", from, [0, 0], into),
      drop: (place: Place) => send("drop", onPage(place), place),
    };
  }

  /** Drags a section by its grip to a place on the page, lets it go, and says what was marked there. */
  function dragTo(widget: string, place: Place): string {
    const { hold, drop } = pickUp(widget);
    const mark = hold(place);
    drop(place);
    expect(marked()).toBe("nothing");
    return mark;
  }

  const widths = (onCustomizationChange: ReturnType<typeof vi.fn>) =>
    storedSections(onCustomizationChange)
      ?.map(({ id, width }) => `${id}:${width ?? "side"}`)
      .join(" ");

  /** Customize Home with these sections, as "needs-you:half activity:side". */
  async function arrange(said: string, holds?: number, alone?: number) {
    const sections = said.split(" ").map((each) => {
      const [id = "", width] = each.split(":");
      return width === "side" ? { id, column: "side" } : { id, column: "main", width };
    }) as HomeSections;
    const { onCustomizationChange, user } = renderArranging({
      customization: { ...UNARRANGED, sections },
    });
    await customize(user);
    layOut(holds, alone);
    return () => widths(onCustomizationChange);
  }

  it("moves a section to the place of the one it is dropped on, in either column, or to a column's end", async () => {
    const stored = await arrange("recent-work:full new-issues:full activity:side");
    expect(dragTo("activity", over("recent-work"))).toBe("recent-work place");
    expect(stored()).toBe("activity:quarter recent-work:full new-issues:full");

    expect(screen.getByText("The side column is empty. Move a section here.")).toBeVisible();
    expect(dragTo("recent-work", [900, 1050])).toBe("side end");
    expect(stored()).toBe("activity:quarter new-issues:full recent-work:side");
    expect(dragTo("activity", over("recent-work"))).toBe("recent-work place");
    expect(stored()).toBe("new-issues:full activity:side recent-work:side");
  });

  it("stands a section beside the one it is held over the side of, and marks that side", async () => {
    const stored = await arrange("recent-work:full new-issues:full activity:side");
    expect(dragTo("activity", over("recent-work", 0.95))).toBe("recent-work after");
    expect(stored()).toBe("recent-work:half activity:half new-issues:full");
    expect(dragTo("new-issues", over("recent-work", 0.1))).toBe("recent-work before");
    expect(stored()).toBe("new-issues:quarter recent-work:quarter activity:half");
    // The middle is that section's place, at the width the moved one has.
    expect(dragTo("activity", over("new-issues"))).toBe("new-issues place");
    expect(stored()).toBe("activity:half new-issues:quarter recent-work:quarter");
  });

  it("only changes the order for a drag straight down by the grip, which hangs before a section", async () => {
    const stored = await arrange(
      "recent-work:half new-issues:half needs-you:half usage:half pull-requests:full",
    );
    const down = (from: string, to: string): Place => [gripX(from), over(to)[1]];
    // It hangs in the page's margin, or between two on a line.
    expect(dragTo("new-issues", down("new-issues", "usage"))).toBe("usage place");
    expect(stored()).toBe(
      "recent-work:half needs-you:half usage:half new-issues:half pull-requests:full",
    );
    expect(dragTo("recent-work", down("recent-work", "usage"))).toBe("usage place");
    expect(stored()).toBe(
      "needs-you:half usage:half recent-work:half new-issues:half pull-requests:full",
    );
  });

  it("takes the room a line leaves for a drag straight into it too", async () => {
    const stored = await arrange("recent-work:quarter needs-you:full new-issues:half usage:half");
    const up: Place = [gripX("usage"), over("recent-work")[1]];
    expect(dragTo("usage", up)).toBe("recent-work after");
    expect(stored()).toBe("recent-work:quarter usage:half needs-you:full new-issues:half");
  });

  it.each([
    ["straight down by its grip", 0],
    ["well into it", 400],
  ])("makes nothing narrower for the room a line leaves, held %s", async (_, aside) => {
    const stored = await arrange("recent-work:half new-issues:half needs-you:half");
    // The line over it closes up, and then there is no room after the last one any more.
    const place: Place = [gripX("new-issues") + aside, over("needs-you")[1]];
    expect(dragTo("new-issues", place)).toBe("needs-you place");
    expect(stored()).toBe("recent-work:half needs-you:half new-issues:half");
  });

  it("tells the room a line leaves from the margin after a full one, however far out", async () => {
    const stored = await arrange(
      "recent-work:half new-issues:half needs-you:half pull-requests:full",
    );
    const past = (widget: string, pixels: number): Place => [
      over(widget, 1)[0] + pixels,
      over(widget)[1],
    ];
    expect(pickUp("recent-work").hold(past("pull-requests", 60))).toBe("pull-requests after");
    expect(dragTo("recent-work", past("needs-you", 1))).toBe("needs-you place");
    expect(stored()).toBe("new-issues:half needs-you:half recent-work:half pull-requests:full");
  });

  it("takes a section by the nearest one where the pointer is over none", async () => {
    const stored = await arrange(
      "recent-work:half new-issues:full needs-you:full activity:side usage:side",
    );
    // The page's margins, the room a line leaves at its end, and the space over a line.
    expect(pickUp("needs-you").hold([1685, 170])).toBe("new-issues after");
    const { hold, drop } = pickUp("activity");
    expect(hold([80, 50])).toBe("recent-work before");
    expect(hold([1500, 50])).toBe("recent-work after");
    expect(hold([900, 230])).toBe("needs-you place");
    // Under its last line a column ends, and where the pointer is says which.
    expect(hold([900, 800])).toBe("main end");
    expect(hold([1900, 800])).toBe("side end");
    drop([1900, 800]);
    expect(stored()).toBe(
      "recent-work:half new-issues:full needs-you:full usage:side activity:side",
    );
  });

  it("has a column's end beside its last section too, where the page is narrow", async () => {
    const stored = await arrange("recent-work:full new-issues:full activity:side", 1);
    const { hold, drop } = pickUp("recent-work");
    expect(hold(over("activity", 0.95))).toBe("activity place");
    expect(hold([1300, 1050])).toBe("side end");
    drop([1300, 1050]);
    expect(stored()).toBe("new-issues:full activity:side recent-work:side");
  });

  it("takes only a section of its own: no text or file dragged over it", async () => {
    await arrange("recent-work:full activity:side");
    expect(fireEvent.dragOver(sectionOf("recent-work"))).toBe(true);
    expect(fireEvent.drop(sectionOf("recent-work"))).toBe(true);
    pickUp("activity");
    expect(fireEvent.dragOver(sectionOf("recent-work"), { dataTransfer: {} })).toBe(false);
  });

  it("marks nothing once the section is held outside the columns", async () => {
    await arrange("recent-work:full new-issues:full activity:side");
    const { hold, leave } = pickUp("activity");
    expect(hold(over("recent-work"))).toBe("recent-work place");
    leave(sectionOf("recent-work"), sectionOf("new-issues"));
    expect(marked()).toBe("recent-work place");
    leave(sectionOf("recent-work"), pageHeader("Customize Home"));
    expect(marked()).toBe("nothing");
    expect(hold(over("recent-work"))).toBe("recent-work place");
  });

  it("marks the edge a section will stand by where the lines close up, not the place it is held over", async () => {
    const stored = await arrange("recent-work:half needs-you:full new-issues:half");
    // The line over it has room for a half, which the lines fill first.
    expect(dragTo("new-issues", over("needs-you"))).toBe("recent-work after");
    expect(stored()).toBe("recent-work:half new-issues:half needs-you:full");
    // A full line gets one of its own, over the half whose place it was let go on.
    expect(dragTo("needs-you", over("new-issues"))).toBe("new-issues above");
    expect(stored()).toBe("recent-work:half needs-you:full new-issues:half");
    // The column's end is beside the last one while its line has room.
    expect(dragTo("recent-work", [900, 800])).toBe("new-issues after");
    expect(stored()).toBe("needs-you:full new-issues:half recent-work:half");
  });

  it.each([
    [
      "the last section has left the side column, whose room goes too",
      "activity:side",
      ["new-issues before", "new-issues after"],
    ],
    [
      "a section has left the side column, which has another",
      "activity:side usage:side",
      ["new-issues place", "main end"],
    ],
  ])("marks what the page draws once %s", async (_, side, [byAnother, atTheEnd]) => {
    // Two to a line beside the side column, and four without it.
    const stored = await arrange(`recent-work:quarter new-issues:quarter ${side}`, 2, 4);
    const { hold, drop } = pickUp("activity");
    expect(hold([900, 800])).toBe(atTheEnd);
    expect(hold(over("new-issues"))).toBe(byAnother);
    drop(over("new-issues"));
    expect(stored()).toMatch(/^recent-work:quarter activity:quarter new-issues:quarter/);
  });

  it("has sides to stand by once that room makes one to a line two", async () => {
    const stored = await arrange("recent-work:full new-issues:full activity:side", 1, 2);
    expect(dragTo("activity", over("recent-work", 0.95))).toBe("recent-work after");
    expect(stored()).toBe("recent-work:half activity:half new-issues:full");
  });

  it.each([
    // A quarter is drawn as a half there, so what is left is a half.
    [2, 1.5, "recent-work after", "recent-work:quarter new-issues:half"],
    // One to a line has nothing beside it, and stays as wide as it was.
    [1, 0.95, "recent-work place", "new-issues:full recent-work:quarter"],
    [1, 1.01, "recent-work place", "new-issues:full recent-work:quarter"],
  ])(
    "takes the room a line leaves as the page draws it, at %i to a line",
    async (holds, along, mark, after) => {
      const stored = await arrange("recent-work:quarter new-issues:full", holds);
      expect(dragTo("new-issues", over("recent-work", along))).toBe(mark);
      expect(stored()).toBe(after);
    },
  );

  it("chooses a section's width on its bar, by keyboard, and keeps the focus there", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);
    // The side column has one width, so its sections have none to choose.
    expect(screen.queryByRole("button", { name: /^Width of Today/ })).toBeNull();

    screen.getByRole("button", { name: "Width of New issues: Full line" }).focus();
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("menu", { name: "Width of New issues" });
    expect(
      within(menu)
        .getAllByRole("menuitemradio")
        .map((item) => item.textContent),
    ).toEqual(["Full line", "Half", "Quarter"]);
    const chosen = within(menu).getByRole("menuitemradio", { name: "Full line" });
    expect(chosen).toBeChecked();
    // The menu takes the keyboard a moment after it opens.
    await waitFor(() => expect(chosen).toHaveFocus());
    await user.keyboard("{ArrowDown}{Enter}");

    expect(storedSections(onCustomizationChange)).toEqual([
      { id: "recent-work", column: "main", width: "full" },
      { id: "new-issues", column: "main", width: "half" },
      { id: "activity", column: "side" },
    ]);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Width of New issues: Half" })).toHaveFocus(),
    );
  });

  it("offers Reset and Undo after only a width changed", async () => {
    const { onCustomizationChange, user } = renderArranging({ customization: UNARRANGED });
    await customize(user);
    await user.click(screen.getByRole("button", { name: "Width of Needs you: Full line" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Quarter" }));

    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(storedSections(onCustomizationChange)).toBeNull();
    expect(screen.getByRole("button", { name: "Width of Needs you: Full line" })).toBeVisible();
    act(() => threadRestUndoStore.current()?.undo());
    expect(storedSections(onCustomizationChange)?.[0]).toEqual({
      id: "needs-you",
      column: "main",
      width: "quarter",
    });
    expect(screen.getByRole("button", { name: "Width of Needs you: Quarter" })).toBeVisible();
  });

  it("brings back Octant's own order with Reset, which stores no order of the person's", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);

    await user.click(screen.getByRole("button", { name: "Reset" }));

    const reset = { ...ARRANGED, board: null, sections: null };
    expect(onCustomizationChange).toHaveBeenLastCalledWith(reset);
    expect(sectionOrder()).toEqual(homeSectionsOf(reset).map(({ id }) => id));
    // The button leaves with the order it undid, and must not take the focus with it.
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
    expect(screen.getByRole("button", { name: "Done" })).toHaveFocus();

    const undo = threadRestUndoStore.current();
    expect(undo?.title).toBe("Home reset");
    act(() => undo?.undo());
    expect(onCustomizationChange).toHaveBeenLastCalledWith({
      ...ARRANGED,
      sections: homeSectionsOf(ARRANGED),
    });
    expect(sectionOrder()).toEqual(ARRANGED.sections?.map(({ id }) => id));
  });

  it("opens a grip's menu on the release, so a press that drags moves the section", async () => {
    const { user } = renderArranging();
    await customize(user);
    const grip = screen.getAllByRole("button", { name: /^Arrange / })[0] as HTMLElement;

    await user.pointer({ keys: "[MouseLeft>]", target: grip });
    expect(screen.queryByRole("menu")).toBeNull();
    await user.pointer({ keys: "[/MouseLeft]", target: grip });
    expect(await screen.findByRole("menuitem", { name: "Move later" })).toBeVisible();
  });

  it("offers no Reset on Octant's own order", async () => {
    const { user } = renderArranging({ customization: UNARRANGED });
    await customize(user);
    expect(screen.getByRole("button", { name: "Done" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
  });

  it("opens a board from before Home had sections with everything the person had on it", async () => {
    const { onCustomizationChange, user } = renderArranging({
      customization: {
        ...UNARRANGED,
        board: [
          { id: "pull-requests", size: "wide" },
          { id: "today", size: "small" },
          { id: "working-now", size: "large" },
          { id: "automations", size: "small" },
        ],
      },
    });
    await customize(user);
    expect(sectionOrder()).toEqual([
      "working-now",
      "finished",
      "automations",
      "pull-requests",
      "activity",
    ]);
    // Looking at it stores nothing; the first change does.
    expect(onCustomizationChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Hide Automations" }));
    expect(storedSections(onCustomizationChange)?.map(({ id }) => id)).toEqual([
      "working-now",
      "finished",
      "pull-requests",
      "activity",
    ]);
  });

  it("lets a person remove historical plugin placements without offering to reinstall them", async () => {
    const gonePlugin = "plugin:20000000-0000-4000-8000-00000000dead:burn-down";
    const { onCustomizationChange, user } = renderArranging({
      customization: {
        ...UNARRANGED,
        sections: [
          { id: gonePlugin, column: "main" },
          { id: "retired-widget", column: "main" },
        ],
      },
    });
    // Home itself draws none of them.
    expect(sectionOrder()).toEqual([]);
    await customize(user);

    const gone = sectionOf(gonePlugin);
    expect(
      within(gone).getByRole("heading", { name: "A widget that is no longer installed" }),
    ).toBeVisible();
    expect(gone).toHaveTextContent("This widget is no longer part of Octant.");
    expect(sectionOf("retired-widget")).toHaveTextContent(
      "This widget is no longer part of Octant.",
    );
    // No id reaches the page, in its words or in a control's name.
    const page = screen.getByRole("region", { name: "Home" });
    expect(page).not.toHaveTextContent(/plugin:|retired-widget/);
    for (const control of within(page).getAllByRole("button")) {
      expect(control).not.toHaveAccessibleName(/plugin:|retired-widget/);
    }

    await user.click(within(gone).getByRole("button", { name: "Remove this widget" }));
    expect(storedSections(onCustomizationChange)).toEqual([
      { id: "retired-widget", column: "main", width: "full" },
    ]);
  });

  it("chooses where the activity counts come from in their section's menu", async () => {
    const { onCustomizationChange, user } = renderArranging({
      customization: { ...ARRANGED, activity: WEEK },
      sources: homeSources({
        activity: {
          read: vi.fn(async () => {
            throw new Error("not read in this test");
          }),
          choice: WEEK,
          onOpenThread: vi.fn(),
        },
      }),
    });
    await customize(user);

    await user.click(screen.getByRole("button", { name: "Arrange Today and this week" }));
    expect(
      await screen.findByRole("menuitemradio", { name: "Your GitHub account" }),
    ).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("menuitemradio", { name: "Recorded by Octant" }));

    expect(onCustomizationChange).toHaveBeenLastCalledWith({
      ...ARRANGED,
      activity: { ...WEEK, source: "octant" },
    });
    // Only the activity counts have a source to choose.
    await user.click(screen.getByRole("button", { name: "Arrange Recent work" }));
    expect(await screen.findByRole("menuitem", { name: "Move later" })).toBeVisible();
    expect(screen.queryByRole("menuitemradio")).toBeNull();
  });
});

describe("Home's widget gallery", () => {
  it("puts what is not on Home first, says what each shows, and adds one at its column's end", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);
    const gallery = await openGallery(user);

    await waitFor(() =>
      expect(within(gallery).getByRole("searchbox", { name: "Search widgets" })).toHaveFocus(),
    );
    const octant = within(gallery).getByRole("list", { name: "Octant" });
    const rows = within(octant).getAllByRole("listitem");
    const onHome = rows.map((row) => within(row).queryByText("On Home") !== null);
    expect(onHome.filter(Boolean)).toHaveLength(3);
    expect(onHome.slice(0, -3)).not.toContain(true);
    for (const row of rows) {
      expect(row.querySelector(".home-gallery__summary")?.textContent).not.toBe("");
    }

    const local = within(octant).getByRole("button", { name: "Add Local servers" });
    const next = local.closest("li")?.nextElementSibling;
    await user.click(local);
    // Its Add is gone, and focus stands on the one that took its place.
    expect(next?.querySelector("button")).toHaveFocus();
    expect(sectionOrder()).toEqual(["recent-work", "new-issues", "running-services", "activity"]);
    expect(storedSections(onCustomizationChange)?.at(2)).toEqual({
      id: "running-services",
      column: "main",
      width: "full",
    });
    const servers = within(octant).getByText("Local servers").closest("li");
    expect(within(servers as HTMLElement).getByText("On Home")).toBeVisible();

    // Numbers stand beside the work.
    await user.click(within(octant).getByRole("button", { name: "Add Plan limits" }));
    expect(storedSections(onCustomizationChange)?.at(-1)).toEqual({ id: "usage", column: "side" });
  });

  it("searches built-in widgets without a plugin gallery", async () => {
    const { user } = renderArranging();
    await customize(user);
    const gallery = await openGallery(user);
    expect(within(gallery).queryByText("From plugins")).toBeNull();

    await user.type(within(gallery).getByRole("searchbox", { name: "Search widgets" }), "servers");
    expect(within(gallery).getByRole("button", { name: "Add Local servers" })).toBeVisible();

    await user.clear(within(gallery).getByRole("searchbox", { name: "Search widgets" }));
    await user.type(within(gallery).getByRole("searchbox", { name: "Search widgets" }), "zzz");
    expect(within(gallery).getByText("No widgets match.")).toBeVisible();

    // The way back empties the field and leaves focus in it.
    await user.click(within(gallery).getByRole("button", { name: "Clear search" }));
    const search = within(gallery).getByRole("searchbox", { name: "Search widgets" });
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(within(gallery).getByRole("list", { name: "Octant" })).toBeVisible();
  });

  it("refuses another widget once Home holds as many as it can", async () => {
    const { user } = renderArranging({ customization: { ...ARRANGED, sections: FULL } });
    await customize(user);
    const gallery = await openGallery(user);

    expect(
      within(gallery).getByText(
        `Home holds ${String(MAX_HOME_CARDS)} widgets. Hide one to add another.`,
      ),
    ).toBeVisible();
    expect(within(gallery).getByRole("button", { name: "Add Local servers" })).toBeDisabled();
  });

  it("closes by Escape and by its Close, handing focus back to Add a widget", async () => {
    const { user } = renderArranging();
    await customize(user);
    await openGallery(user);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: "Add a widget" })).toHaveFocus());

    const gallery = await openGallery(user);
    await user.click(within(gallery).getByRole("button", { name: /^Close/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: "Add a widget" })).toHaveFocus());
    // The page is still being arranged until Done.
    expect(screen.getByRole("heading", { level: 1, name: "Customize Home" })).toBeVisible();
  });

  it("creates a personal widget, shows it in Yours and on Home, and lets the person delete it", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);
    const gallery = await openGallery(user);

    await user.click(within(gallery).getByRole("button", { name: "Make a widget" }));
    const form = within(gallery).getByRole("form", { name: "Make a widget" });

    // Empty title is refused inline.
    await user.click(within(form).getByRole("button", { name: "Create & add" }));
    expect(within(form).getByText("Enter a widget title.")).toBeVisible();

    await user.type(within(form).getByLabelText("Title"), "Active work view");
    await user.click(within(form).getByRole("button", { name: "Create & add" }));

    const yours = within(gallery).getByRole("list", { name: "Yours" });
    expect(within(yours).getByText("Active work view")).toBeVisible();
    expect(within(yours).getByText("On Home")).toBeVisible();

    const saved = onCustomizationChange.mock.lastCall?.[0] as HomeCardCustomization;
    expect(saved.customWidgets).toHaveLength(1);
    const created = saved.customWidgets?.[0];
    expect(created).toMatchObject({
      kind: "read",
      title: "Active work view",
      icon: "running",
      read: "working-threads",
    });
    expect(created?.id).toMatch(/^custom:/);
    expect(saved.sections?.at(2)).toEqual({ id: created?.id, column: "main", width: "full" });
    expect(within(sectionOf(created?.id ?? "")).getByText("Active work view")).toBeVisible();

    // Deleting removes it from both Yours and Home.
    await user.click(within(yours).getByRole("button", { name: "Delete Active work view" }));
    expect(within(gallery).queryByText("Active work view")).toBeNull();
    expect(sectionOrder()).not.toContain(created?.id);
    const afterDelete = onCustomizationChange.mock.lastCall?.[0] as HomeCardCustomization;
    expect(afterDelete.customWidgets).toEqual([]);
    expect(afterDelete.sections).toEqual(homeSectionsOf(ARRANGED));
  });

  it("saves a made widget to Yours and leaves a full Home as it is", async () => {
    const { onCustomizationChange, user } = renderArranging({
      customization: { ...ARRANGED, sections: FULL },
    });
    await customize(user);
    const gallery = await openGallery(user);

    await user.click(within(gallery).getByRole("button", { name: "Make a widget" }));
    const form = within(gallery).getByRole("form", { name: "Make a widget" });
    await user.type(within(form).getByLabelText("Title"), "Overflow widget");
    await user.click(within(form).getByRole("button", { name: "Create & add" }));

    expect(
      within(gallery).getByText(
        `Saved to Yours. Home holds ${String(MAX_HOME_CARDS)} widgets, so hide one to add it.`,
      ),
    ).toBeVisible();
    const yours = within(gallery).getByRole("list", { name: "Yours" });
    expect(within(yours).getByText("Overflow widget")).toBeVisible();
    expect(within(yours).getByRole("button", { name: "Add Overflow widget" })).toBeDisabled();
    const saved = onCustomizationChange.mock.lastCall?.[0] as HomeCardCustomization;
    expect(saved.sections).toHaveLength(MAX_HOME_CARDS);
    expect(saved.customWidgets).toHaveLength(1);
  });
});
