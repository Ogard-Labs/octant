import type { AutomationClient } from "@octant/client-runtime";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import {
  decodeCodeProjectPullRequestView,
  decodeProjectId,
  decodeUtcTimestamp,
  type CodeProjectPullRequestView,
} from "@octant/contracts";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlockId,
  decodeCanvasId,
} from "@octant/contracts/canvas";
import type { HomeCustomWidget } from "@octant/contracts/home-widgets";
import type { HomeBoardPlacements, HomeCardCustomization } from "@octant/contracts/shell";
import { HOME_TILE_GEOMETRY, homeBoardOf } from "@octant/domain/home-board";
import { octantHomeWidgets } from "@octant/plugin-host/octant-home-widgets";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import {
  decodeThreadPendingRequest,
  type ThreadPendingRequest,
} from "@octant/contracts/pending-requests";
import { automationSummaryFixture } from "../../automation/automationTestFixtures";
import { workApproval } from "../../palette/pendingRequests.test-fixtures";
import { NewThreadFoot } from "../../shell/NewThreadFoot";
import { SurfaceLoading } from "../../surface/SurfaceLoading";
import { homeBoardOutline } from "../homeBoardOutline";
import { HomePage } from "../HomePage";
import type { HomeThreadCounts } from "../HomeStatusLine";
import type { ActivityQuery } from "@octant/contracts/code-home-activity";
import { resolveActivityRange } from "@octant/domain/activity-range-policy";
import { PlanUsageProvider } from "../../usage/PlanUsageContext";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { RailAccount } from "../../shell/SidebarProfile";
import { canvasFixture } from "../../canvas/test-fixtures";
import { HomeBoard } from "./HomeBoard";
import {
  PullRequestActionsContext,
  type PullRequestActions,
} from "../../code/PullRequestActionsMenu";
import { HomeTile } from "./HomeTile";
import type { HomeBoardRow } from "./reading";
import {
  activityView,
  boardSources,
  listedThread,
  NOW,
  planUsage,
  pullRequest,
  pullRequestView,
  todayAt,
  turnsReport,
} from "./HomeBoard.test-fixtures";
import type { HomeBoardSources } from "./reads/sources";

const COUNTS: HomeThreadCounts = { needYou: 0, working: 0 };
const NO_CHOICES: HomeCardCustomization = { order: [], visibility: [] };

function never<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

function deferred<T>() {
  let resolveIt: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolveIt = done;
  });
  return { promise, resolve: resolveIt };
}

function renderBoard(
  placements: HomeBoardPlacements,
  sources: HomeBoardSources,
  options: {
    readonly counts?: HomeThreadCounts;
    readonly pullRequestsPart?: boolean;
    readonly customWidgets?: ReadonlyArray<HomeCustomWidget>;
  } = {},
) {
  return render(
    <HomeBoard
      counts={options.counts ?? COUNTS}
      {...(options.customWidgets === undefined ? {} : { customWidgets: options.customWidgets })}
      generation={0}
      placements={placements}
      pullRequestsPart={options.pullRequestsPart ?? false}
      sources={sources}
    />,
  );
}

function renderPage(sources: HomeBoardSources, customization: HomeCardCustomization) {
  const page = (next: HomeBoardSources, choices: HomeCardCustomization) => (
    <HomePage
      counts={COUNTS}
      customization={choices}
      onClose={vi.fn()}
      onCustomizationChange={vi.fn()}
      pullRequestsPart
      sources={next}
    />
  );
  const rendered = render(page(sources, customization));
  return {
    ...rendered,
    rerenderPage: (next: HomeBoardSources, choices: HomeCardCustomization) =>
      rendered.rerender(page(next, choices)),
  };
}

/** Every tile in reading order, with its widget, its size and its slots. */
function tiles(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>(".home-tile")].map((tile) => ({
    widget: tile.dataset.widget,
    size: tile.dataset.size,
    slots: tile.querySelectorAll(".home-tile__slot").length,
  }));
}

function tile(widget: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`.home-tile[data-widget="${widget}"]`);
  if (found === null) throw new Error(`No ${widget} tile on the board.`);
  return found;
}

/** The titles a list tile draws, slot by slot, with blank slots as "". */
function slotTitles(widget: string): ReadonlyArray<string> {
  return [...tile(widget).querySelectorAll<HTMLElement>(".home-tile__slot")].map(
    (slot) => slot.querySelector(".home-tile__row-title")?.textContent ?? "",
  );
}

describe("Home's board", () => {
  it("draws every placed widget's box on the first frame, in the stored order and size, before any read answers", () => {
    const placements: HomeBoardPlacements = [
      { id: "pull-requests", size: "large" },
      { id: "new-issues", size: "small" },
      { id: "computers", size: "wide" },
      { id: "plugin:20000000-0000-4000-8000-000000000099:status", size: "small" },
      { id: "usage", size: "small" },
      { id: "ci-failures", size: "wide" },
    ];
    const load = vi.fn(() => never<CodeProjectPullRequestView>());
    const sources = boardSources({
      pullRequests: { ...boardSources().pullRequests, load },
      issues: { loadOpenLinearIssues: () => never(), onPickIssue: vi.fn() },
    });
    const { container } = renderBoard(placements, sources);

    expect(tiles(container)).toEqual(
      placements.map((placement) => ({
        widget: placement.id,
        size: placement.size,
        slots: HOME_TILE_GEOMETRY[placement.size].slots,
      })),
    );
    expect(tile("pull-requests")).toHaveAttribute("aria-busy", "true");
    // A tile waiting on its read moves: its slots' bars carry the shared sheen.
    expect(tile("pull-requests").querySelector(".home-tile__slot .skeleton")).not.toBeNull();
    expect(container.querySelector(".skeleton--still")).toBeNull();
  });

  it("keeps each widget's slots in every state: loading, empty, partly filled and full", async () => {
    const placements: HomeBoardPlacements = [{ id: "pull-requests", size: "wide" }];
    const answers: ReadonlyArray<ReadonlyArray<number>> = [[], [1, 2], [1, 2, 3, 4, 5]];
    const states: Array<{ state: string | undefined; slots: number }> = [];
    const loading = renderBoard(
      placements,
      boardSources({
        pullRequests: { ...boardSources().pullRequests, load: () => never() },
      }),
    );
    states.push({
      state: tile("pull-requests").dataset.state,
      slots: tiles(loading.container)[0]?.slots ?? 0,
    });
    loading.unmount();
    for (const numbers of answers) {
      const answered = renderBoard(
        placements,
        boardSources({
          pullRequests: {
            ...boardSources().pullRequests,
            load: async () => pullRequestView(numbers.map((number) => pullRequest(number))),
          },
        }),
      );
      await waitFor(() => expect(tile("pull-requests").dataset.state).not.toBe("loading"));
      states.push({
        state: tile("pull-requests").dataset.state,
        slots: tiles(answered.container)[0]?.slots ?? 0,
      });
      answered.unmount();
    }

    expect(states).toEqual([
      { state: "loading", slots: 3 },
      { state: "empty", slots: 3 },
      { state: "ready", slots: 3 },
      { state: "ready", slots: 3 },
    ]);
  });

  it("says in one sentence that a widget is empty and leaves its other slots blank", () => {
    renderBoard([{ id: "recent-work", size: "small" }], boardSources());

    const slots = [...tile("recent-work").querySelectorAll(".home-tile__slot")];
    expect(slots.map((slot) => slot.textContent)).toEqual(["Nothing to continue yet.", "", ""]);
    expect(within(tile("recent-work")).queryByRole("button", { name: /^See all/ })).toBeNull();
  });

  it("says a pass or a failure in a toned chip, and running, waiting or anything else in a quiet chip", () => {
    const stands = (id: string, tone: HomeBoardRow["tone"], chip: string): HomeBoardRow => ({
      id,
      glyph: "thread",
      tone,
      label: chip,
      title: `Thread ${id}`,
      meta: [],
      chip,
    });
    render(
      <HomeTile
        emptySentence="Nothing to continue yet."
        id="recent-work"
        name="Recent work"
        reading={{
          status: "ready",
          rows: [
            stands("a", "positive", "Passed"),
            stands("b", "negative", "Failing"),
            stands("c", "held", "Waiting"),
            stands("d", "progress", "Running"),
            stands("e", "neutral", "In progress"),
          ],
        }}
        size="large"
        view={{ piece: "list" }}
      />,
    );
    const list = screen.getByRole("region", { name: "Recent work" });
    const chip = (word: string) =>
      within(list).getByText(word).closest("[data-slot='status-chip']");
    // Every state is the one shared chip; its tone picks the ink, and only a
    // pass or a failure is inked (the chip's own test pins the inks).
    expect(chip("Passed")).toHaveAttribute("data-tone", "positive");
    expect(chip("Failing")).toHaveAttribute("data-tone", "negative");
    for (const word of ["Waiting", "Running", "In progress"]) {
      expect(chip(word)?.getAttribute("data-tone")).toMatch(/^(held|progress|neutral)$/);
    }
  });

  it("says in one sentence that a read failed, rather than that nothing is there", async () => {
    renderBoard(
      [{ id: "ci-failures", size: "wide" }],
      boardSources({
        pullRequests: {
          ...boardSources().pullRequests,
          load: async () => {
            throw new Error("offline");
          },
        },
      }),
    );

    expect(
      await within(tile("ci-failures")).findByText("Octant could not read checks."),
    ).toBeVisible();
    expect(within(tile("ci-failures")).queryByText(/No failing checks/)).toBeNull();
  });

  const automationClient = (): AutomationClient =>
    ({
      list: vi.fn(async () => ({
        items: [
          automationSummaryFixture({ nextDueAt: decodeUtcTimestamp(new Date(NOW).toISOString()) }),
        ],
      })),
    }) as unknown as AutomationClient;
  const pendingRequests = (): PendingRequestClient => ({
    list: vi.fn(async () => ({ requests: [workApproval()], truncated: false })),
  });
  const issueList = async () => ({
    rows: [
      {
        id: "issue-1",
        identifier: "ENG-7",
        title: "Draw the board",
        url: "https://linear.app/team/issue/ENG-7",
        state: { name: "Todo", type: "unstarted" },
      },
    ],
  });
  const reviewed = async () =>
    pullRequestView([
      pullRequest(1, {
        checks: "failing",
        failingChecks: [{ name: "Web tests" }],
      }),
    ]);
  it("marks the issue icon and identifier with the reported state and keeps unrecognized states neutral", async () => {
    renderBoard(
      [{ id: "new-issues", size: "small" }],
      boardSources({
        issues: {
          loadOpenLinearIssues: async () => ({
            rows: [
              ...(await issueList()).rows,
              {
                id: "issue-2",
                identifier: "ENG-8",
                title: "Another issue",
                url: "https://linear.app/team/issue/ENG-8",
                state: { name: "Other", type: "other" },
              },
            ],
          }),
          onPickIssue: vi.fn(),
        },
      }),
    );
    const issues = within(tile("new-issues"));
    expect(await issues.findByText("ENG-7")).toHaveAttribute("data-forge-state", "open");
    expect(issues.getByRole("img", { name: "Open issue" })).toHaveAttribute(
      "data-forge-state",
      "open",
    );
    expect(issues.getByText("ENG-8")).toHaveAttribute("data-forge-state", "unknown");
  });
  const seeAll: ReadonlyArray<{
    readonly widget: string;
    readonly name: string;
    readonly owner: string;
    readonly sources: (open: () => void) => HomeBoardSources;
  }> = [
    {
      widget: "needs-you",
      name: "Needs you",
      owner: "the Inbox",
      sources: (open) =>
        boardSources({
          needsYou: {
            pendingRequestClient: pendingRequests(),
            answerClients: {},
            feedRevision: 0,
            settings: {},
            workspace: {},
            modes: ["work"],
            projectNames: new Map(),
            threadProviders: new Map(),
            now: NOW,
            onOpenThread: vi.fn(),
            onOpenInbox: open,
          } as never,
        }),
    },
    {
      widget: "working-now",
      name: "Working now",
      owner: "Running",
      sources: (open) =>
        boardSources({
          workingNow: {
            ...boardSources().workingNow,
            threads: [listedThread(1, { activity: "working" })],
            onOpenRunning: open,
          },
        }),
    },
    {
      widget: "pull-requests",
      name: "Your pull requests",
      owner: "Pull requests",
      sources: (open) =>
        boardSources({
          pullRequests: { ...boardSources().pullRequests, load: reviewed, onOpenAll: open },
        }),
    },
    {
      widget: "ci-failures",
      name: "CI failures",
      owner: "Pull requests",
      sources: (open) =>
        boardSources({
          pullRequests: { ...boardSources().pullRequests, load: reviewed, onOpenAll: open },
        }),
    },
    {
      widget: "new-issues",
      name: "New issues",
      owner: "Issues",
      sources: (open) =>
        boardSources({
          issues: {
            loadOpenLinearIssues: issueList,
            onPickIssue: vi.fn(),
            onOpenAll: open,
          },
        }),
    },
    {
      widget: "open-issues",
      name: "Open issues",
      owner: "Issues",
      sources: (open) =>
        boardSources({
          issues: {
            loadOpenLinearIssues: issueList,
            onPickIssue: vi.fn(),
            onOpenAll: open,
          },
        }),
    },
    {
      widget: "computers",
      name: "Computers",
      owner: "Running",
      sources: (open) =>
        boardSources({
          computers: {
            ...boardSources().computers,
            hosts: [
              { hostId: "remote", name: "Remote", connection: "offline", figuresAllowed: false },
            ],
            onOpenAll: open,
          },
        }),
    },
    {
      widget: "automations",
      name: "Automations",
      owner: "Automations",
      sources: (open) =>
        boardSources({
          automations: { client: automationClient(), onOpen: vi.fn(), onOpenAll: open },
        }),
    },
    {
      widget: "routines-due-today",
      name: "Routines due today",
      owner: "Automations",
      sources: (open) =>
        boardSources({
          automations: { client: automationClient(), onOpen: vi.fn(), onOpenAll: open },
        }),
    },
    {
      widget: "your-repositories",
      name: "Your repositories",
      owner: "Clone repositories",
      sources: (open) =>
        boardSources({
          repositories: {
            ...boardSources().repositories,
            availability: { status: "available" },
            client: {
              authenticationSnapshot: vi.fn(),
              executeAuthenticationCommand: vi.fn(),
              recordRecentRepository: vi.fn(),
              readCatalogue: vi.fn().mockResolvedValue({
                kind: "repositories",
                page: {
                  rows: [{ owner: "octant", name: "guide", visibility: "public" }],
                  hasNextPage: false,
                },
              }),
            },
            onOpenAll: open,
          },
        }),
    },
    {
      widget: "usage",
      name: "Usage",
      owner: "Settings › Usage",
      sources: (open) => boardSources({ onOpenUsage: open }),
    },
    {
      widget: "today",
      name: "Today",
      owner: "Settings › Usage",
      sources: (open) => boardSources({ onOpenUsage: open }),
    },
  ];

  it.each(seeAll)(
    "leads See all to the place that owns the list: $name to $owner",
    async ({ widget, name, sources }) => {
      const user = userEvent.setup();
      const open = vi.fn();
      renderBoard([{ id: widget, size: "wide" }], sources(open));

      await user.click(await screen.findByRole("button", { name: `See all of ${name}` }));

      expect(open).toHaveBeenCalledTimes(1);
    },
  );

  it("offers no See all on a widget whose whole list it already shows", () => {
    renderBoard([{ id: "running-services", size: "small" }], boardSources());

    expect(screen.queryByRole("button", { name: /^See all/ })).toBeNull();
  });

  it.each([
    { widget: "recent-work", name: "Recent work" },
    { widget: "pinned-threads", name: "Pinned threads" },
  ])("names $name without a link or a count, since no page lists the rest", async (entry) => {
    const many = [1, 2, 3, 4, 5].map((index) => listedThread(index));
    renderBoard(
      [{ id: entry.widget, size: "wide" }],
      boardSources({
        recentWork: { ...boardSources().recentWork, threads: many },
        pinnedThreads: {
          ...boardSources().pinnedThreads,
          threads: many.map(({ thread }) => ({
            threadId: thread.threadId,
            title: thread.title,
            pinned: true,
            lifecycle: "active",
          })),
        },
      }),
    );

    const region = await screen.findByRole("region", { name: entry.name });
    expect(within(region).getAllByRole("listitem")).toHaveLength(3);
    const heading = within(region).getByRole("heading", { name: entry.name });
    expect(heading).toHaveTextContent(new RegExp(`^${entry.name}$`));
    expect(within(heading).queryByRole("button")).toBeNull();
    expect(heading.querySelector("svg")).toBeNull();
  });

  it("keeps the saved order of the default widgets when another window resets Home", () => {
    const board = homeBoardOf(NO_CHOICES);
    const sources = boardSources();
    const { container, rerenderPage } = renderPage(sources, { ...NO_CHOICES, board });
    const order = () => tiles(container).map(({ widget }) => widget);
    expect(order()).toEqual(board.map(({ id }) => id));
    rerenderPage(sources, { ...NO_CHOICES, board: null });
    expect(order()).toEqual(board.map(({ id }) => id));
  });

  it("adds or removes no widget while the page is open, even when GitHub turns out to be off", () => {
    const stored: HomeCardCustomization = {
      ...NO_CHOICES,
      board: [
        { id: "pull-requests", size: "wide" },
        { id: "recent-work", size: "small" },
        { id: "ci-failures", size: "wide" },
      ],
    };
    const before = boardSources({
      pullRequests: { ...boardSources().pullRequests, availability: { status: "loading" } },
      failingChecks: { ...boardSources().failingChecks, availability: { status: "loading" } },
    });
    const { container, rerenderPage } = renderPage(before, stored);
    const drawn = tiles(container);

    const off = { status: "unavailable", sentence: "GitHub is off." } as const;
    rerenderPage(
      boardSources({
        pullRequests: { ...before.pullRequests, availability: off },
        failingChecks: { ...before.failingChecks, availability: off },
      }),
      // Another window arranged the board meanwhile; it shows on the next open.
      { ...NO_CHOICES, board: [{ id: "recent-work", size: "large" }] },
    );

    expect(tiles(container)).toEqual(drawn);
    expect(within(tile("pull-requests")).getByText("GitHub is off.")).toBeVisible();
    expect(within(tile("ci-failures")).getByText("GitHub is off.")).toBeVisible();
  });

  it("reads once for two widgets that declare the same read, and not at all for a widget not on the board", async () => {
    const linear = vi.fn(async () => ({ rows: [] }));
    const load = vi.fn(async () => pullRequestView([]));
    const automations = automationClient();
    const readResources = vi.fn(async () => ({ status: "refused" as const }));
    const sources = boardSources({
      pullRequests: { ...boardSources().pullRequests, load },
      issues: { loadOpenLinearIssues: linear, onPickIssue: vi.fn() },
      automations: { client: automations, onOpen: vi.fn(), onOpenAll: vi.fn() },
      computers: {
        ...boardSources().computers,
        hosts: [
          { hostId: "local", name: "This computer", connection: "connected", figuresAllowed: true },
          { hostId: "devbox", name: "Devbox", connection: "connected", figuresAllowed: true },
        ],
        readResources,
      },
    });
    const both = renderBoard(
      [
        // A widget whose read this window cannot make stands first and stops none after it.
        { id: "usage", size: "small" },
        { id: "open-issues", size: "small" },
        { id: "new-issues", size: "small" },
        { id: "pull-requests", size: "wide" },
        { id: "ci-failures", size: "wide" },
      ],
      sources,
      { pullRequestsPart: true },
    );
    await waitFor(() => expect(tile("new-issues").dataset.state).toBe("empty"));
    await waitFor(() => expect(tile("ci-failures").dataset.state).toBe("empty"));
    expect(linear).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(1);
    expect(automations.list).toHaveBeenCalledTimes(1);
    expect(readResources).not.toHaveBeenCalled();
    both.unmount();

    linear.mockClear();
    load.mockClear();
    vi.mocked(automations.list).mockClear();
    renderBoard([{ id: "recent-work", size: "small" }], sources);
    await act(async () => {
      await Promise.resolve();
    });
    expect(linear).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(automations.list).not.toHaveBeenCalled();
  });

  it("keeps the last answer drawn while Refresh reads again", async () => {
    const user = userEvent.setup();
    const second = deferred<CodeProjectPullRequestView>();
    const load = vi
      .fn<() => Promise<CodeProjectPullRequestView>>()
      .mockResolvedValueOnce(pullRequestView([pullRequest(1)]))
      .mockReturnValueOnce(second.promise);
    renderPage(boardSources({ pullRequests: { ...boardSources().pullRequests, load } }), {
      ...NO_CHOICES,
      board: [{ id: "pull-requests", size: "wide" }],
    });
    await waitFor(() => expect(slotTitles("pull-requests")).toEqual(["Pull request 1", "", ""]));

    await user.click(screen.getByRole("button", { name: "Refresh Home" }));

    expect(load).toHaveBeenCalledTimes(2);
    expect(slotTitles("pull-requests")).toEqual(["Pull request 1", "", ""]);
    expect(tile("pull-requests")).not.toHaveAttribute("aria-busy");
    expect(tile("pull-requests").querySelector(".skeleton")).toBeNull();

    await act(async () => {
      second.resolve(pullRequestView([pullRequest(1), pullRequest(2)]));
      await second.promise;
    });
    expect(slotTitles("pull-requests")).toEqual(["Pull request 1", "Pull request 2", ""]);
  });

  it("keeps a list tile's rows in their slots while the pointer is over it", async () => {
    const user = userEvent.setup();
    const placements: HomeBoardPlacements = [{ id: "recent-work", size: "wide" }];
    const withThreads = (threads: ReturnType<typeof listedThread>[]) =>
      boardSources({ recentWork: { ...boardSources().recentWork, threads } });
    const { rerender } = renderBoard(placements, withThreads([listedThread(1), listedThread(2)]));
    expect(slotTitles("recent-work")).toEqual(["Task 1", "Task 2", ""]);

    await user.hover(within(tile("recent-work")).getByRole("list"));
    const board = (sources: HomeBoardSources) => (
      <HomeBoard
        counts={COUNTS}
        generation={0}
        placements={placements}
        pullRequestsPart={false}
        sources={sources}
      />
    );
    // Task 1 settles elsewhere and Task 0 arrives, newer than both.
    rerender(board(withThreads([listedThread(0), listedThread(2)])));
    expect(slotTitles("recent-work")).toEqual(["Task 1", "Task 2", "Task 0"]);
    expect(tile("recent-work").querySelector('[data-row-id$="thread-1"]')).toHaveAttribute(
      "data-settled",
    );

    await user.unhover(within(tile("recent-work")).getByRole("list"));
    expect(slotTitles("recent-work")).toEqual(["Task 0", "Task 2", ""]);
  });

  it("lists two rows in a Small tile, each with room for its title on two lines", () => {
    const threads = [listedThread(1), listedThread(2), listedThread(3)];
    renderBoard(
      [{ id: "recent-work", size: "small" }],
      boardSources({ recentWork: { ...boardSources().recentWork, threads } }),
    );
    expect(slotTitles("recent-work")).toEqual(["Task 1", "Task 2"]);
  });

  it("keeps an answered request's row in its slot until the pointer leaves the widget", async () => {
    const user = userEvent.setup();
    const approval = (index: number) =>
      decodeThreadPendingRequest({
        ...workApproval(),
        threadId: `33333333-3333-4333-8333-00000000000${String(index)}`,
        threadTitle: `Report ${String(index)}`,
        answer: {
          requestId: `11111111-1111-4111-8111-00000000000${String(index)}`,
          expectedVersion: 3,
        },
      });
    const execute = vi.fn(async () => undefined);
    const waiting = (requests: ReadonlyArray<ThreadPendingRequest>, read: number) =>
      boardSources({
        needsYou: {
          pendingRequestClient: { list: vi.fn() },
          answerClients: { workRequestClient: { execute } },
          shared: {
            read: {
              status: "ready",
              requests,
              workflowQuestions: [],
              asks: [],
              lostOfferModes: new Set(),
              read,
            },
            refresh: vi.fn(),
          },
          feedRevision: 0,
          settings: {},
          workspace: {},
          modes: ["work"],
          projectNames: new Map(),
          threadProviders: new Map(),
          now: NOW,
          onOpenThread: vi.fn(),
          onOpenInbox: vi.fn(),
        } as never,
      });
    const placements: HomeBoardPlacements = [{ id: "needs-you", size: "wide" }];
    const board = (sources: HomeBoardSources) => (
      <HomeBoard
        counts={COUNTS}
        generation={0}
        placements={placements}
        pullRequestsPart={false}
        sources={sources}
      />
    );
    const requestTitles = () =>
      [...tile("needs-you").querySelectorAll<HTMLElement>(".home-tile__slot")].map(
        (slot) => slot.querySelector(".pending-request__title")?.textContent ?? "",
      );
    const { rerender } = render(board(waiting([approval(1), approval(2)], 1)));
    expect(requestTitles()).toEqual(["Report 1", "Report 2", ""]);

    await user.hover(within(tile("needs-you")).getByRole("list"));
    const first = screen.getByRole("group", { name: "Report 1 is waiting for you" });
    await user.click(within(first).getByRole("button", { name: "Approve" }));
    expect(execute).toHaveBeenCalledTimes(1);
    // The window's next read no longer lists the answered request.
    rerender(board(waiting([approval(2)], 2)));

    expect(requestTitles()).toEqual(["Report 1", "Report 2", ""]);
    const settled = screen.getByRole("group", { name: "Report 1 is waiting for you" });
    expect(settled.closest(".home-tile__slot")).toHaveAttribute("data-settled");
    expect(within(settled).getByRole("status")).toHaveTextContent("Approved here");
    expect(within(settled).queryByRole("button", { name: "Approve" })).toBeNull();

    // The answer the pointer pressed has left the row, so the pointer now
    // rests on the list itself before it leaves.
    await user.hover(within(tile("needs-you")).getByRole("list"));
    await user.unhover(within(tile("needs-you")).getByRole("list"));
    expect(requestTitles()).toEqual(["Report 2", "", ""]);
  });

  it("leaves running and waiting threads out of Recent work", () => {
    renderBoard(
      [{ id: "recent-work", size: "large" }],
      boardSources({
        recentWork: {
          ...boardSources().recentWork,
          threads: [
            listedThread(1, { activity: "working" }),
            listedThread(2, { activity: "attention" }),
            listedThread(3, { awaitingKind: "approval" }),
            listedThread(4),
          ],
        },
      }),
    );

    expect(slotTitles("recent-work").filter((title) => title !== "")).toEqual(["Task 4"]);
  });

  it("says how many threads need you and are working with the numbers New thread's foot line shows", async () => {
    const counts: HomeThreadCounts = { needYou: 2, working: 3 };
    renderBoard(
      [{ id: "recent-work", size: "small" }],
      boardSources({
        pullRequests: {
          ...boardSources().pullRequests,
          load: async () => pullRequestView([pullRequest(1), pullRequest(2), pullRequest(3)]),
        },
      }),
      { counts, pullRequestsPart: true },
    );
    render(
      <NewThreadFoot needYou={counts.needYou} onOpenHome={vi.fn()} working={counts.working} />,
    );

    expect(
      await screen.findByText(
        (_, element) =>
          element?.classList.contains("home-status") === true &&
          element.textContent === "2 threads need you · 3 working · 3 open pull requests",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        (_, element) =>
          element?.classList.contains("new-thread-foot__counts") === true &&
          element.textContent === "2 threads need you · 3 working · ",
      ),
    ).toBeVisible();
  });

  it("names a single waiting thread and a single open pull request", async () => {
    renderBoard(
      [{ id: "recent-work", size: "small" }],
      boardSources({
        pullRequests: {
          ...boardSources().pullRequests,
          load: async () => pullRequestView([pullRequest(1)]),
        },
      }),
      { counts: { needYou: 1, working: 0 }, pullRequestsPart: true },
    );

    await waitFor(() =>
      expect(document.querySelector(".home-status")?.textContent).toBe(
        "1 thread needs you · 0 working · 1 open pull request",
      ),
    );
  });

  it("leaves the pull requests out of the status line when they cannot be read", () => {
    renderBoard(
      [{ id: "recent-work", size: "small" }],
      boardSources({
        pullRequests: {
          ...boardSources().pullRequests,
          availability: {
            status: "unavailable",
            sentence: "Sign in to GitHub to see pull requests.",
          },
        },
      }),
      { counts: { needYou: 1, working: 0 }, pullRequestsPart: true },
    );

    const line = document.querySelector(".home-status");
    expect(line?.textContent).toBe("1 thread needs you · 0 working");
    expect(line?.querySelector(".skeleton")).toBeNull();
  });

  it("draws the board's outline at the stored sizes while the page's code loads", () => {
    const board: HomeBoardPlacements = [
      { id: "needs-you", size: "large" },
      { id: "recent-work", size: "small" },
      { id: "plugin:20000000-0000-4000-8000-000000000099:status", size: "wide" },
    ];
    const outline = homeBoardOutline({
      codeClient: {} as never,
      counts: COUNTS,
      githubPluginEffective: true,
      settings: { homeCards: { ...NO_CHOICES, board } } as never,
    });
    const loading = render(<SurfaceLoading variant="board" {...outline} />);
    const outlined = tiles(loading.container).map(({ size, slots }) => ({ size, slots }));
    loading.unmount();
    const page = renderBoard(board, boardSources());

    expect(outlined).toEqual(
      board.map((placement) => ({
        size: placement.size,
        slots: HOME_TILE_GEOMETRY[placement.size].slots,
      })),
    );
    expect(tiles(page.container).map(({ size, slots }) => ({ size, slots }))).toEqual(outlined);
  });

  it("waits for placed Your repositories and Branches with work to push fetches before reporting answered", async () => {
    const repoDeferred = deferred<{
      readonly kind: "repositories";
      readonly page: {
        readonly rows: ReadonlyArray<never>;
        readonly hasNextPage: false;
        readonly freshness: { readonly status: "fresh" };
      };
    }>();
    const branchesDeferred = deferred<{
      readonly version: 1;
      readonly branches: ReadonlyArray<never>;
      readonly observedAt: string;
    }>();
    const onAnswered = vi.fn();
    const readCatalogue = vi.fn(() => repoDeferred.promise);
    const readBranches = vi.fn(() => branchesDeferred.promise);

    render(
      <HomeBoard
        counts={COUNTS}
        generation={0}
        onAnswered={onAnswered}
        placements={[
          { id: "your-repositories", size: "wide" },
          { id: "branches-to-push", size: "wide" },
        ]}
        pullRequestsPart={false}
        sources={boardSources({
          repositories: {
            availability: { status: "available" },
            client: { readCatalogue } as never,
            localRepositoryKeys: new Set(),
            onClone: vi.fn(),
          },
          branchesToPush: {
            availability: { status: "available" },
            read: readBranches as never,
            onPush: vi.fn(),
          },
        })}
      />,
    );

    await waitFor(() => {
      expect(readCatalogue).toHaveBeenCalledTimes(1);
      expect(readBranches).toHaveBeenCalledTimes(1);
    });
    expect(onAnswered).not.toHaveBeenCalled();

    await act(async () => {
      repoDeferred.resolve({
        kind: "repositories",
        page: { rows: [], hasNextPage: false, freshness: { status: "fresh" } },
      });
      await repoDeferred.promise;
    });
    expect(onAnswered).not.toHaveBeenCalled();

    await act(async () => {
      branchesDeferred.resolve({
        version: 1,
        branches: [],
        observedAt: new Date(NOW).toISOString(),
      });
      await branchesDeferred.promise;
    });
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
  });

  it("places only Octant's own widgets on the default board, each at a size it offers", () => {
    const widgets = new Map(octantHomeWidgets().map((widget) => [widget.id, widget]));
    for (const placement of homeBoardOf(NO_CHOICES)) {
      const widget = widgets.get(placement.id);
      expect(widget, placement.id).toBeDefined();
      expect(widget?.declaration.sizes, placement.id).toContain(placement.size);
    }
  });
});

describe("Home's figures and chart", () => {
  const WEEK_STARTS_ON = 1;

  function weekStart(): string {
    const resolved = resolveActivityRange({
      range: { kind: "this-week" },
      nowMs: Date.now(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      weekStartsOn: WEEK_STARTS_ON,
    });
    if (resolved.status !== "ready" || resolved.current.startMs === null) {
      throw new Error("fixture range refused");
    }
    return new Date(resolved.current.startMs).toISOString();
  }

  /** Each figure's caption with what it says, in the order the tile draws them. */
  function figures(widget: string): ReadonlyArray<string> {
    return [...tile(widget).querySelectorAll<HTMLElement>(".home-figure")].map((figure) =>
      [figure.getAttribute("aria-label"), figure.querySelector(".home-figure__value")?.textContent]
        .filter((part) => part !== null && part !== undefined)
        .join(" "),
    );
  }

  it("shows plan usage from the window's one usage reading", async () => {
    const usage = planUsage([
      { name: "Personal", windows: { five_hour: 0.2, seven_day: 0.5 } },
      { name: "Team", windows: { five_hour: 0.9 } },
    ]);
    render(
      <PlanUsageProvider client={usage.client} instances={usage.instances}>
        <RailAccount
          onOpenNavigator={vi.fn()}
          onOpenSettings={vi.fn()}
          profile={defaultShellSettings().userProfile}
        />
        <HomeBoard
          counts={COUNTS}
          generation={0}
          placements={[{ id: "usage", size: "wide" }]}
          pullRequestsPart={false}
          sources={boardSources()}
        />
      </PlanUsageProvider>,
    );

    await waitFor(() => expect(tile("usage").dataset.state).toBe("ready"));
    // Highest use first, each window named with its account while there are two.
    expect(
      within(tile("usage"))
        .getAllByRole("meter")
        .map(
          (meter) => `${meter.getAttribute("aria-label")}: ${meter.getAttribute("aria-valuetext")}`,
        ),
    ).toEqual(["Team · 5h: 10% left", "Personal · Week: 50% left", "Personal · 5h: 80% left"]);
    // The rail's ring and the tile read the one snapshot the window holds.
    expect(usage.list).toHaveBeenCalledTimes(1);
  });

  it("draws the same remaining percentage that each usage meter announces, even at the limit", async () => {
    const usage = planUsage([
      {
        name: "Personal",
        windows: { five_hour: 1, seven_day: 0.35 },
        resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    ]);
    render(
      <PlanUsageProvider client={usage.client} instances={usage.instances}>
        <HomeBoard
          counts={COUNTS}
          generation={0}
          placements={[{ id: "usage", size: "small" }]}
          pullRequestsPart={false}
          sources={boardSources()}
        />
      </PlanUsageProvider>,
    );

    await waitFor(() => expect(tile("usage").dataset.state).toBe("ready"));
    const meters = within(tile("usage")).getAllByRole("meter");
    const spent = meters.find((meter) => meter.getAttribute("data-level") === "spent");
    const ok = meters.find((meter) => meter.getAttribute("data-level") === "ok");
    expect(spent).toBeDefined();
    expect(ok).toBeDefined();
    expect(spent?.getAttribute("aria-valuetext")).toBe("limit reached");
    expect(spent).toHaveAccessibleDescription(/Resets in/);
    expect(spent?.getAttribute("aria-valuenow")).toBe("0");
    expect(spent?.querySelector<HTMLElement>(".home-meter__fill")?.style.width).toBe("0%");
    expect(ok?.getAttribute("aria-valuenow")).toBe("65");
    expect(ok?.querySelector<HTMLElement>(".home-meter__fill")?.style.width).toBe("65%");
  });

  it("draws today's turns in the person's own hours", async () => {
    const diagnostics = vi.fn(async () =>
      turnsReport([
        { at: todayAt(9, 10), stopReason: "end-of-turn" },
        { at: todayAt(9, 40), stopReason: "failed" },
        { at: todayAt(9, 50), stopReason: "end-of-turn" },
        { at: todayAt(14, 5), stopReason: "end-of-turn" },
      ]),
    );
    renderBoard(
      [{ id: "today", size: "large" }],
      boardSources({ turns: { client: { diagnostics } } }),
    );

    const table = await within(tile("today")).findByRole("table", { name: "Turns today by hour" });
    expect(diagnostics).toHaveBeenCalledTimes(1);
    expect(diagnostics).toHaveBeenCalledWith({
      filter: { from: todayAt(0).toISOString() },
      bucket: "hour",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    const hour = new Intl.DateTimeFormat(undefined, { hour: "numeric" });
    const rows = within(table)
      .getAllByRole("row")
      .map((row) => row.textContent);
    expect(rows).toHaveLength(25);
    expect(rows).toContain(`${hour.format(todayAt(9))}3`);
    expect(rows).toContain(`${hour.format(todayAt(14))}1`);
    expect(rows).toContain(`${hour.format(todayAt(10))}0`);
    const current = within(tile("today")).getByRole("img", { current: "time" });
    expect(current).toHaveAttribute("tabindex", "0");
    const user = userEvent.setup();
    current.focus();
    await user.keyboard("{Home}{ArrowRight>9/}");
    expect(document.activeElement).toHaveAccessibleName(`${hour.format(todayAt(9))} · 3 turns`);
    expect(await screen.findByRole("tooltip", { name: /3 turns/ })).toBeVisible();
    expect(within(tile("today")).getByText("4", { selector: ".home-chart__total" })).toBeVisible();
    expect(within(tile("today")).getByText("3 finished · 1 failed")).toBeVisible();
  });

  it("says no turns yet today over an axis that stays drawn", async () => {
    const diagnostics = vi.fn(async () => turnsReport([]));
    renderBoard(
      [{ id: "today", size: "wide" }],
      boardSources({ turns: { client: { diagnostics } } }),
    );

    expect(await within(tile("today")).findByText("No turns yet today.")).toBeVisible();
    expect(tile("today").querySelectorAll(".home-chart__tick")).toHaveLength(4);
    expect(tile("today").dataset.state).toBe("empty");
  });

  it("shows the week's four figures for the board's timeframe and opens their records", async () => {
    const user = userEvent.setup();
    const calls: ActivityQuery[] = [];
    const read = vi.fn(async (query: ActivityQuery) => {
      calls.push(query);
      return query.kind === "read" && query.card === "runs"
        ? activityView({ source: "octant", count: 5, comparisonCount: undefined })
        : activityView();
    });
    renderBoard(
      [{ id: "activity", size: "wide" }],
      boardSources({
        activity: {
          read,
          choice: { sharedRange: { kind: "this-week" }, source: "github", pins: [] },
          onOpenThread: vi.fn(),
          weekStartsOn: WEEK_STARTS_ON,
        },
      }),
    );

    expect(within(tile("activity")).getByRole("heading", { name: "This week" })).toBeVisible();
    await waitFor(() => expect(tile("activity").dataset.state).toBe("ready"));
    expect(figures("activity")).toEqual([
      "Pull requests merged 2",
      "Issues closed 2",
      "Releases published 2",
      "Successful runs 5",
    ]);
    expect(calls.map((query) => (query.kind === "read" ? query.current.from : ""))).toEqual(
      Array.from({ length: 4 }, () => weekStart()),
    );
    expect(within(tile("activity")).getAllByText("+1 vs last week")).toHaveLength(3);

    await user.click(
      within(tile("activity")).getByRole("button", {
        name: "Pull requests merged: 2. Show records",
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: /Pull requests merged/ });
    expect(within(dialog).getByText("Ship the panel")).toBeVisible();
  });

  it("draws a figure not yet known as a bar at the figure's size", async () => {
    const read = vi.fn((query: ActivityQuery) =>
      query.kind === "read" && query.card === "runs"
        ? never<never>()
        : Promise.resolve(activityView()),
    );
    renderBoard(
      [{ id: "activity", size: "wide" }],
      boardSources({
        activity: {
          read,
          choice: { sharedRange: { kind: "this-week" }, source: "github", pins: [] },
          onOpenThread: vi.fn(),
        },
      }),
    );
    const runs = () => screen.getByRole("group", { name: "Successful runs" });
    // Before any read answers every figure holds its bars, and the tile says it is busy.
    expect(tile("activity")).toHaveAttribute("aria-busy", "true");
    expect(runs().querySelector(".home-figure__value .skeleton")).not.toBeNull();

    await waitFor(() => expect(figures("activity")[0]).toBe("Pull requests merged 2"));
    expect(runs().querySelector(".home-figure__value .skeleton")).not.toBeNull();
    // Each bar carries the shared sheen, so a tile still waiting shows it is
    // loading rather than reading as a blank grey box.
    expect(tile("activity").querySelector(".skeleton--still")).toBeNull();
  });

  it("renders a pinned Canvas block read-only inside its fixed tile box and opens its source Canvas", async () => {
    const user = userEvent.setup();
    const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
    const blockId = decodeCanvasBlockId("metric-1");
    const onOpenCanvas = vi.fn();
    const get = vi.fn<CanvasClient["get"]>(async () => ({
      kind: "ready",
      version: {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        canvasId,
        versionId: "22222222-2222-4222-8222-222222222222" as never,
        sequence: 1,
        definition: canvasFixture,
        createdBy: {
          kind: "local-user",
          actorId: "88888888-8888-4888-8888-888888888888" as never,
        },
        createdAt: "2026-08-01T21:00:00.000Z" as never,
      },
    }));
    const customWidget: HomeCustomWidget = {
      id: "custom:pinned-metric",
      kind: "canvas-block",
      title: "Volume",
      canvasId,
      blockId,
      sourceLabel: "Signed Q3 report",
      icon: "gauge",
      sizes: ["small", "wide", "large"],
      defaultSize: "small",
    };

    renderBoard(
      [{ id: customWidget.id, size: "small" }],
      boardSources({ canvas: { client: { get }, onOpenCanvas } }),
      { customWidgets: [customWidget] },
    );

    const pinned = tile(customWidget.id);
    expect(pinned).toHaveAttribute("data-size", "small");
    // A cold load still imports the Canvas renderer after the read answers.
    expect(await within(pinned).findByText("421", {}, { timeout: 5000 })).toBeVisible();
    expect(within(pinned).getByText("units")).toBeVisible();
    expect(pinned).toHaveAttribute("data-state", "ready");
    expect(get).toHaveBeenCalledTimes(1);

    await user.click(within(pinned).getByRole("button", { name: "See all of Volume" }));
    expect(onOpenCanvas).toHaveBeenCalledWith({
      canvasId,
      mode: "chat",
      projectId: canvasFixture.provenance.projectId,
      title: canvasFixture.title,
    });
  });

  it("shows an honest unavailable or failed state rather than empty when a pinned Canvas block cannot be read", async () => {
    const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
    const widget: HomeCustomWidget = {
      id: "custom:missing-block",
      kind: "canvas-block",
      title: "Deleted chart",
      canvasId,
      blockId: decodeCanvasBlockId("no-such-block"),
      icon: "chart",
      sizes: ["wide", "large"],
      defaultSize: "wide",
    };

    // Unauthorized Canvas
    const unauth = renderBoard(
      [{ id: widget.id, size: "wide" }],
      boardSources({
        canvas: {
          client: {
            get: vi.fn<CanvasClient["get"]>(async () => ({ kind: "unauthorized", canvasId })),
          },
        },
      }),
      { customWidgets: [widget] },
    );
    expect(
      await within(tile(widget.id)).findByText("This Canvas is not authorized in this window."),
    ).toBeVisible();
    expect(tile(widget.id)).toHaveAttribute("data-state", "unavailable");
    unauth.unmount();

    // Missing block inside an authorized Canvas
    const missing = renderBoard(
      [{ id: widget.id, size: "wide" }],
      boardSources({
        canvas: {
          client: {
            get: vi.fn<CanvasClient["get"]>(async () => ({
              kind: "ready",
              version: {
                schemaVersion: CANVAS_SCHEMA_VERSION,
                canvasId,
                versionId: "22222222-2222-4222-8222-222222222222" as never,
                sequence: 1,
                definition: canvasFixture,
                createdBy: {
                  kind: "local-user",
                  actorId: "88888888-8888-4888-8888-888888888888" as never,
                },
                createdAt: "2026-08-01T21:00:00.000Z" as never,
              },
            })),
          },
        },
      }),
      { customWidgets: [widget] },
    );
    expect(
      await within(tile(widget.id)).findByText("This Canvas block is no longer in the Canvas."),
    ).toBeVisible();
    expect(tile(widget.id)).toHaveAttribute("data-state", "unavailable");
    missing.unmount();

    // Failed fetch
    renderBoard(
      [{ id: widget.id, size: "wide" }],
      boardSources({
        canvas: {
          client: {
            get: vi.fn(async () => {
              throw new Error("offline");
            }),
          },
        },
      }),
      { customWidgets: [widget] },
    );
    expect(
      await within(tile(widget.id)).findByText("Octant could not read this Canvas."),
    ).toBeVisible();
    expect(tile(widget.id)).toHaveAttribute("data-state", "failed");
  });
});

describe("Home board's stylesheet", () => {
  const surface = readFileSync(resolve(import.meta.dirname, "../../styles/surface.css"), "utf8");

  function rule(selector: string, within = surface): string {
    const from = within.indexOf(`${selector} {`);
    expect(from, `${selector} has a rule`).toBeGreaterThanOrEqual(0);
    return within.slice(from, within.indexOf("}", from));
  }

  function containerRule(minimum: string): string {
    const from = surface.indexOf(`@container home-board (width >= ${minimum}) {`);
    expect(from, `a ${minimum} board has its rule`).toBeGreaterThanOrEqual(0);
    return surface.slice(from, surface.indexOf("\n}", from));
  }

  it("gives each widget size one fixed height and lays the board in four, two or one columns by its own width", () => {
    const { row, gap, head, slot } = {
      row: 164,
      gap: 16,
      head: 36,
      slot: 40,
    };
    // The geometry the domain promises a tile is the one the sheet draws.
    expect(HOME_TILE_GEOMETRY.small).toMatchObject({ rows: 1, slots: 3 });
    expect(HOME_TILE_GEOMETRY.large).toMatchObject({ rows: 2, slots: 7 });
    expect(head + 8 + HOME_TILE_GEOMETRY.small.slots * slot).toBeLessThanOrEqual(row);
    expect(head + 8 + HOME_TILE_GEOMETRY.large.slots * slot).toBeLessThanOrEqual(2 * row + gap);

    expect(rule(".home-board")).toMatch(/container:\s*home-board \/ inline-size/);
    const grid = rule(".home-board__grid");
    expect(grid).toMatch(new RegExp(`grid-auto-rows:\\s*${String(row)}px`));
    expect(grid).toMatch(new RegExp(`gap:\\s*${String(gap)}px`));
    expect(grid).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\)/);
    const box = rule(".home-tile");
    expect(box).toMatch(new RegExp(`grid-template-rows:\\s*${String(head)}px minmax\\(0, 1fr\\)`));
    expect(box).toMatch(/overflow:\s*hidden/);
    expect(box).not.toMatch(/(^|\s)(min-|max-)?height:/);
    expect(rule('.home-tile[data-size="large"]')).toMatch(/grid-row:\s*span 2/);
    expect(rule(".home-tile__slots")).toMatch(new RegExp(`grid-auto-rows:\\s*${String(slot)}px`));

    const two = containerRule("36rem");
    expect(rule(".home-board__grid", two)).toMatch(
      /grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/,
    );
    expect(rule('.home-tile:not([data-size="small"])', two)).toMatch(/grid-column:\s*span 2/);
    expect(rule(".home-board__grid", containerRule("67.5rem"))).toMatch(
      /grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/,
    );
  });
});

describe("GitLab merge requests on Home", () => {
  const acmeProject = decodeProjectId("10000000-0000-4000-8000-000000000002");
  const mirrorProject = decodeProjectId("10000000-0000-4000-8000-000000000003");
  const mergeRequest = (
    projectId: typeof acmeProject,
    title: string,
  ): (typeof CodeProjectPullRequestView.Encoded)["rows"][number] => ({
    ...pullRequest(12, { projectId }),
    forge: "gitlab",
    projectName: "Platform app",
    repositoryOwner: "acme/platform",
    repositoryName: "app",
    title,
    author: "grace",
    checks: "failing",
    failingChecks: [{ name: "pipeline: test" }],
  });
  const gitlabView = (): CodeProjectPullRequestView => {
    const github = pullRequestView([pullRequest(3, { author: "grace" })]);
    return decodeCodeProjectPullRequestView({
      version: 1,
      query: { version: 1, forges: ["gitlab"] },
      projects: [
        {
          kind: "connected",
          projectId: String(github.projects[0]?.projectId),
          projectName: "Octant",
          repositoryOwner: "octant",
          repositoryName: "octant",
        },
        {
          kind: "connected",
          projectId: acmeProject,
          projectName: "Platform app",
          forge: "gitlab",
          repositoryOwner: "acme/platform",
          repositoryName: "app",
          host: "code.acme.io",
        },
        // The same path on another address is another repository, where the
        // person signs in as someone else.
        {
          kind: "connected",
          projectId: mirrorProject,
          projectName: "Mirror",
          forge: "gitlab",
          repositoryOwner: "acme/platform",
          repositoryName: "app",
          host: "gitlab.com",
        },
      ],
      rows: [
        pullRequest(3, { author: "grace" }),
        mergeRequest(acmeProject, "Read merge requests"),
        mergeRequest(mirrorProject, "Someone else's mirror"),
      ],
      repositoriesTruncated: false,
      pullRequestsTruncated: false,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: new Date(NOW).toISOString() },
      generatedAt: new Date(NOW).toISOString(),
    });
  };

  it("a nested-group merge request opens from Your pull requests and from CI failures on its own host", async () => {
    const onOpenRow = vi.fn();
    const onStartFix = vi.fn();
    const load = vi.fn(async () => gitlabView());
    const logins = vi.fn(
      async () =>
        new Map([
          ["code.acme.io", "grace"],
          ["gitlab.com", "ada"],
        ]),
    );
    renderBoard(
      [
        { id: "pull-requests", size: "wide" },
        { id: "ci-failures", size: "wide" },
      ],
      boardSources({
        pullRequests: {
          ...boardSources().pullRequests,
          load,
          onOpenRow,
          gitlab: { forges: ["gitlab"], logins },
        },
        failingChecks: { ...boardSources().failingChecks, onStartFix },
      }),
    );

    const yours = tile("pull-requests");
    await userEvent.click(await within(yours).findByText("Read merge requests"));
    expect(onOpenRow).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: acmeProject,
        forge: "gitlab",
        repositoryOwner: "acme/platform",
        repositoryName: "app",
        number: 12,
      }),
    );
    expect(yours).toHaveTextContent("app · !12 · ");
    expect(within(yours).getByText("!12")).toHaveAttribute("data-forge-state", "open");
    // Grace's GitHub pull request is not Ada's, and the mirror's is not Grace's there.
    expect(within(yours).queryByText("Pull request 3")).toBeNull();
    expect(within(yours).queryByText("Someone else's mirror")).toBeNull();

    const failures = tile("ci-failures");
    expect(await within(failures).findByText("!12")).toHaveAttribute("data-forge-state", "open");
    expect(failures).toHaveTextContent("app!12");
    await userEvent.click(within(failures).getByRole("button", { name: /Start a fix/ }));
    expect(onStartFix).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: acmeProject,
        branch: "feature/12",
        // On GitLab #12 is an issue, so the draft names the merge request.
        prompt: expect.stringContaining("CI is failing on merge request !12: Read merge requests"),
      }),
    );
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith({ version: 1, forges: ["gitlab"] });
    expect(logins).toHaveBeenCalled();
  });

  it("names a GitLab row's More button for its merge request, !12", () => {
    const actions: PullRequestActions = {
      activeMode: "code",
      openInSidePanel: vi.fn(),
      openAsTab: vi.fn(),
      openInBrowser: vi.fn(),
      openInSystemBrowser: vi.fn(),
      copyLink: vi.fn(),
      addressOf: () => undefined,
    };
    render(
      <PullRequestActionsContext value={actions}>
        <HomeTile
          emptySentence="No pull requests."
          id="pull-requests"
          name="Your pull requests"
          reading={{
            status: "ready",
            rows: [
              {
                id: "mr",
                glyph: "pull-request",
                tone: "neutral",
                label: "Open",
                title: "Read merge requests",
                meta: [],
                pullRequest: {
                  identity: {
                    projectId: acmeProject,
                    forge: "gitlab",
                    repositoryOwner: "acme/platform",
                    repositoryName: "app",
                    number: 12,
                  },
                  title: "Read merge requests",
                },
              },
            ],
          }}
          size="large"
          view={{ piece: "list" }}
        />
      </PullRequestActionsContext>,
    );
    expect(screen.getByRole("button", { name: "More for merge request !12" })).toBeVisible();
  });

  it("lists GitLab's merge requests while GitHub is off", async () => {
    const off = { status: "unavailable", sentence: "GitHub is off." } as const;
    renderBoard(
      [{ id: "pull-requests", size: "wide" }],
      boardSources({
        pullRequests: {
          ...boardSources().pullRequests,
          availability: off,
          load: async () => gitlabView(),
          gitlab: { forges: ["gitlab"], logins: async () => new Map([["code.acme.io", "grace"]]) },
        },
      }),
    );
    expect(await within(tile("pull-requests")).findByText("Read merge requests")).toBeVisible();
    expect(within(tile("pull-requests")).queryByText("GitHub is off.")).toBeNull();
  });
});
