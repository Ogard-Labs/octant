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
import type { HomeCardCustomization } from "@octant/contracts/shell";
import type { HomeDropMark } from "@octant/domain";
import { homeSectionColumn, homeSectionsOf } from "@octant/domain/home-sections";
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
import { automationSummaryFixture } from "@octant/domain/automation-fixtures";
import { workApproval } from "../../palette/pendingRequests.test-fixtures";
import { HomePage } from "../HomePage";
import type { HomeThreadCounts } from "../homeCounts";
import type { ActivityQuery } from "@octant/contracts/code-home-activity";
import { resolveActivityRange } from "@octant/domain/activity-range-policy";
import { PlanUsageProvider } from "../../usage/PlanUsageContext";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { RailAccount } from "../../shell/SidebarProfile";
import { canvasFixture } from "../../canvas/test-fixtures";
import { HomeSectionsView } from "./HomeSectionsView";
import {
  PullRequestActionsContext,
  type PullRequestActions,
} from "../../checkout/PullRequestActionsMenu";
import { HOME_SECTION_ROWS, HomeSection } from "./HomeSection";
import type { HomeRow } from "./reading";
import {
  activityView,
  arranging,
  homeSources,
  listedThread,
  NOW,
  planUsage,
  pullRequest,
  pullRequestView,
  todayAt,
  turnsReport,
} from "./HomeSectionsView.test-fixtures";
import type { ActivityReadSource, HomeReadSources } from "./reads/sources";

const COUNTS: HomeThreadCounts = { needYou: 0, working: 0, finished: 0 };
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

/** Home's sections by id, each in the column it starts in. */
function sectionsView(
  ids: ReadonlyArray<string>,
  sources: HomeReadSources,
  options: {
    readonly counts?: HomeThreadCounts;
    readonly customWidgets?: ReadonlyArray<HomeCustomWidget>;
    readonly arranged?: boolean;
    readonly onRefresh?: () => void;
    readonly onAnswered?: () => void;
  } = {},
) {
  return (
    <HomeSectionsView
      arranging={options.arranged === true ? arranging() : undefined}
      counts={options.counts ?? COUNTS}
      {...(options.customWidgets === undefined ? {} : { customWidgets: options.customWidgets })}
      generation={0}
      {...(options.onAnswered === undefined ? {} : { onAnswered: options.onAnswered })}
      onRefresh={options.onRefresh ?? vi.fn()}
      sections={ids.map((id) => ({ id, column: homeSectionColumn({ id }) }))}
      sources={sources}
    />
  );
}

function renderSections(...args: Parameters<typeof sectionsView>) {
  const rendered = render(sectionsView(...args));
  return {
    ...rendered,
    rerenderSections: (...next: Parameters<typeof sectionsView>) =>
      rendered.rerender(sectionsView(...next)),
  };
}

function renderPage(sources: HomeReadSources, customization: HomeCardCustomization) {
  const page = (next: HomeReadSources, choices: HomeCardCustomization) => (
    <HomePage
      counts={COUNTS}
      customization={choices}
      onCustomizationChange={vi.fn()}
      onNewThread={vi.fn()}
      sources={next}
    />
  );
  const rendered = render(page(sources, customization));
  return {
    ...rendered,
    rerenderPage: (next: HomeReadSources, choices: HomeCardCustomization) =>
      rendered.rerender(page(next, choices)),
  };
}

/** The sections standing on Home, in reading order. */
function drawn(): ReadonlyArray<string | undefined> {
  return [...document.querySelectorAll<HTMLElement>(".home-section")].map(
    (section) => section.dataset.widget,
  );
}

function section(widget: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`.home-section[data-widget="${widget}"]`);
  if (found === null) throw new Error(`No ${widget} section on Home.`);
  return found;
}

/** The titles a list section draws, in its order. */
function rowTitles(widget: string): ReadonlyArray<string> {
  return [...section(widget).querySelectorAll<HTMLElement>(".home-section__row")].map(
    (row) => row.querySelector(".home-section__row-title")?.textContent ?? "",
  );
}

/** The lines that stand where a section that could not be read would. */
function notes(): ReadonlyArray<string | null> {
  return [...document.querySelectorAll(".home-note > span")].map((note) => note.textContent);
}

async function settled() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("Home's sections", () => {
  it("draws a section once its read has something for it, in the person's order, and nothing for the others", async () => {
    const waiting = deferred<CodeProjectPullRequestView>();
    renderSections(
      ["pull-requests", "recent-work", "pinned-threads", "usage"],
      homeSources({
        pullRequests: { ...homeSources().pullRequests, load: () => waiting.promise },
        recentWork: { ...homeSources().recentWork, threads: [listedThread(1, {}, "chat")] },
      }),
    );
    expect(drawn()).toEqual(["recent-work"]);
    expect(document.querySelector(".skeleton")).toBeNull();

    await act(async () => {
      waiting.resolve(pullRequestView([pullRequest(1)]));
      await waiting.promise;
    });
    // Recent work is in the main column, pull requests beside it.
    expect(drawn()).toEqual(["recent-work", "pull-requests"]);
    expect(screen.queryByText("No pinned threads.")).toBeNull();
    expect(notes()).toEqual([]);
  });

  it("holds a place for as many requests as the window counts while their list is read", () => {
    const needsYou = {
      pendingRequestClient: { list: () => never() },
      answerClients: {},
      feedRevision: 0,
      settings: {},
      workspace: {},
      modes: ["work"],
      projectNames: new Map(),
      threadProviders: new Map(),
      now: NOW,
      onOpenThread: vi.fn(),
      onOpenInbox: vi.fn(),
    } as never;
    const promised = renderSections(["needs-you"], homeSources({ needsYou }), {
      counts: { needYou: 2, working: 0, finished: 0 },
    });
    expect(section("needs-you")).toHaveAttribute("aria-busy", "true");
    expect(section("needs-you").querySelectorAll(".home-section__row .skeleton")).not.toHaveLength(
      0,
    );
    expect(section("needs-you").querySelectorAll(".home-section__row")).toHaveLength(2);
    expect(section("needs-you").querySelector(".skeleton--still")).toBeNull();
    promised.unmount();

    renderSections(["needs-you"], homeSources({ needsYou }));
    expect(drawn()).toEqual([]);
  });

  it("puts the plan's limits and the numbers beside the work, and gives one column alone the whole width", () => {
    const threads = [listedThread(1, { activity: "working" })];
    const sources = homeSources({
      workingNow: { ...homeSources().workingNow, threads },
    });
    const { rerenderSections } = renderSections(["working-now", "usage"], sources);
    const columns = () => document.querySelector<HTMLElement>(".home-columns");
    expect(columns()).toHaveAttribute("data-columns", "main");
    expect(document.querySelector(".home-columns__side")).toBeNull();

    // Every section stands while Home is arranged, so both columns do.
    rerenderSections(["working-now", "usage"], sources, { arranged: true });
    expect(columns()).toHaveAttribute("data-columns", "both");
    expect(
      within(document.querySelector<HTMLElement>(".home-columns__side") as HTMLElement).getByRole(
        "region",
        { name: "Plan limits" },
      ),
    ).toBeVisible();
  });

  it("says why a section is empty only while Home is arranged", () => {
    const { rerenderSections } = renderSections(["pinned-threads"], homeSources());
    expect(drawn()).toEqual([]);

    rerenderSections(["pinned-threads"], homeSources(), { arranged: true });
    expect(within(section("pinned-threads")).getByText("No pinned threads.")).toBeVisible();
    expect(
      within(section("pinned-threads")).queryByRole("button", { name: /^See all/ }),
    ).toBeNull();
  });

  it("says a pass or a failure in a toned chip, and running, waiting or anything else in a quiet chip", () => {
    const stands = (id: string, tone: HomeRow["tone"], chip: string): HomeRow => ({
      id,
      glyph: "thread",
      tone,
      label: chip,
      title: `Thread ${id}`,
      meta: [],
      chip,
    });
    render(
      <HomeSection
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

  it("says in one line with Try again that a read failed, once however many sections show it", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    const mine: HomeCustomWidget = {
      id: "custom:mine",
      kind: "read",
      title: "Mine",
      icon: "pull-request",
      read: "pull-requests",
      sizes: ["wide"],
      defaultSize: "wide",
    };
    renderSections(
      ["pull-requests", mine.id, "ci-failures"],
      homeSources({
        pullRequests: {
          ...homeSources().pullRequests,
          load: async () => {
            throw new Error("offline");
          },
        },
      }),
      { customWidgets: [mine], onRefresh },
    );

    expect(await screen.findByText("Octant could not read pull requests.")).toBeVisible();
    expect(notes()).toEqual([
      "Octant could not read pull requests.",
      "Octant could not read checks.",
    ]);
    expect(drawn()).toEqual([]);
    expect(screen.queryByText(/No open pull requests/)).toBeNull();

    const [again] = screen.getAllByRole("button", { name: "Try again" });
    if (again === undefined) throw new Error("No Try again beside the failed read.");
    await user.click(again);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("offers the step that sets a source up, and leaves out what this window cannot read at all", async () => {
    const user = userEvent.setup();
    const connect = vi.fn();
    const sources = homeSources({
      workingNow: {
        ...homeSources().workingNow,
        threads: [listedThread(1, { activity: "working" })],
      },
      pullRequests: {
        ...homeSources().pullRequests,
        availability: {
          status: "unavailable",
          sentence: "GitHub is not connected.",
          action: { label: "Connect", onSelect: connect },
        },
      },
    });
    const { rerenderSections } = renderSections(
      ["working-now", "pull-requests", "open-issues"],
      sources,
    );
    expect(notes()).toEqual(["GitHub is not connected."]);
    // It is no news, so it stands under what is, and never alone in a column.
    const line = screen.getByText("GitHub is not connected.").closest("p");
    const main = document.querySelector(".home-columns__main");
    expect(main?.lastElementChild).toBe(line?.parentElement);
    expect(main?.firstElementChild?.firstElementChild).toHaveAttribute(
      "data-widget",
      "working-now",
    );
    await user.click(screen.getByRole("button", { name: "Connect" }));
    expect(connect).toHaveBeenCalledOnce();

    // A first day is the title, the composer and the ground, not a list of things to set up.
    rerenderSections(["working-now", "pull-requests", "open-issues"], {
      ...sources,
      workingNow: homeSources().workingNow,
    });
    expect(notes()).toEqual([]);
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
  it("marks the issue icon with the reported state and keeps unrecognized states neutral, with the identifier in the quiet ink", async () => {
    renderSections(
      ["new-issues"],
      homeSources({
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
    expect(await screen.findByText("ENG-7")).toBeVisible();
    const issues = within(section("new-issues"));
    const mark = (name: string) =>
      issues.getByText(name).closest(".home-section__row")?.querySelector("[role='img']");
    expect(issues.getByRole("img", { name: "Open issue" })).toBe(mark("ENG-7"));
    // Nobody has started it, so it is the grey ring the Issues page draws.
    expect(mark("ENG-7")).toHaveAttribute("data-forge-state", "unknown");
    expect(mark("ENG-8")).toHaveAttribute("data-forge-state", "unknown");
    // The mark says the state in colour once; the identifier only places the row.
    expect(issues.getByText("ENG-7")).not.toHaveAttribute("data-forge-state");
  });
  const seeAll: ReadonlyArray<{
    readonly widget: string;
    readonly name: string;
    readonly owner: string;
    readonly sources: (open: () => void) => HomeReadSources;
  }> = [
    {
      widget: "needs-you",
      name: "Needs you",
      owner: "the Inbox",
      sources: (open) =>
        homeSources({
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
      name: "Working",
      owner: "Running",
      sources: (open) =>
        homeSources({
          workingNow: {
            ...homeSources().workingNow,
            threads: [listedThread(1, { activity: "working" })],
            onOpenRunning: open,
          },
        }),
    },
    {
      widget: "pull-requests",
      name: "Pull requests",
      owner: "Pull requests",
      sources: (open) =>
        homeSources({
          pullRequests: { ...homeSources().pullRequests, load: reviewed, onOpenAll: open },
        }),
    },
    {
      widget: "ci-failures",
      name: "CI failures",
      owner: "Pull requests",
      sources: (open) =>
        homeSources({
          pullRequests: { ...homeSources().pullRequests, load: reviewed, onOpenAll: open },
        }),
    },
    {
      widget: "new-issues",
      name: "New issues",
      owner: "Issues",
      sources: (open) =>
        homeSources({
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
        homeSources({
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
        homeSources({
          computers: {
            ...homeSources().computers,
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
        homeSources({
          automations: { client: automationClient(), onOpen: vi.fn(), onOpenAll: open },
        }),
    },
    {
      widget: "routines-due-today",
      name: "Automations due today",
      owner: "Automations",
      sources: (open) =>
        homeSources({
          automations: { client: automationClient(), onOpen: vi.fn(), onOpenAll: open },
        }),
    },
    {
      widget: "your-repositories",
      name: "Your repositories",
      owner: "Clone repositories",
      sources: (open) =>
        homeSources({
          repositories: {
            ...homeSources().repositories,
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
  ];

  it.each(seeAll)(
    "leads See all to the place that owns the list: $name to $owner",
    async ({ widget, name, sources }) => {
      const user = userEvent.setup();
      const open = vi.fn();
      renderSections([widget], sources(open));

      await user.click(await screen.findByRole("button", { name: `See all of ${name}` }));

      expect(open).toHaveBeenCalledTimes(1);
    },
  );

  it("lists five rows of a longer list and says how many there are", async () => {
    const numbers = [1, 2, 3, 4, 5, 6, 7, 8];
    renderSections(
      ["pull-requests"],
      homeSources({
        pullRequests: {
          ...homeSources().pullRequests,
          load: async () => pullRequestView(numbers.map((number) => pullRequest(number))),
        },
      }),
    );
    const region = await screen.findByRole("region", { name: "Pull requests" });
    expect(within(region).getAllByRole("listitem")).toHaveLength(HOME_SECTION_ROWS);
    expect(within(region).getByText("5 of 8")).toBeVisible();
    expect(
      within(region).getByRole("button", { name: "See all of Pull requests" }),
    ).toHaveAccessibleDescription("5 of 8");
  });

  it.each([
    { widget: "recent-work", name: "Recent work" },
    { widget: "pinned-threads", name: "Pinned threads" },
  ])("names $name without a link or a count, since no page lists the rest", async (entry) => {
    const many = [1, 2, 3, 4, 5, 6].map((index) => listedThread(index, {}, "chat"));
    renderSections(
      [entry.widget],
      homeSources({
        recentWork: { ...homeSources().recentWork, threads: many },
        pinnedThreads: {
          ...homeSources().pinnedThreads,
          threads: many.map(({ thread }) => ({
            threadId: thread.threadId,
            title: thread.title,
            mode: "chat",
            pinned: true,
            lifecycle: "active",
          })),
        },
      }),
    );

    const region = await screen.findByRole("region", { name: entry.name });
    expect(within(region).getAllByRole("listitem")).toHaveLength(HOME_SECTION_ROWS);
    const heading = within(region).getByRole("heading", { name: entry.name });
    expect(heading).toHaveTextContent(new RegExp(`^${entry.name}$`));
    expect(within(heading).queryByRole("button")).toBeNull();
    expect(heading.querySelector("svg")).toBeNull();
    expect(region.querySelector(".home-section__count")).toBeNull();
  });

  it("keeps the order the page opened with when another window arranges or resets Home", () => {
    const sections = [
      { id: "pinned-threads", column: "main" },
      { id: "recent-work", column: "main" },
    ] as const;
    const threads = [listedThread(1, { pinned: true }, "chat")];
    const sources = homeSources({
      recentWork: { ...homeSources().recentWork, threads },
      pinnedThreads: {
        ...homeSources().pinnedThreads,
        threads: threads.map(({ thread }) => ({
          threadId: thread.threadId,
          title: thread.title,
          mode: "chat",
          pinned: true,
          lifecycle: "active",
        })),
      },
    });
    const { rerenderPage } = renderPage(sources, { ...NO_CHOICES, sections });
    expect(drawn()).toEqual(["pinned-threads", "recent-work"]);
    rerenderPage(sources, { ...NO_CHOICES, sections: [{ id: "recent-work", column: "side" }] });
    expect(drawn()).toEqual(["pinned-threads", "recent-work"]);
    rerenderPage(sources, { ...NO_CHOICES, sections: null });
    expect(drawn()).toEqual(["pinned-threads", "recent-work"]);
  });

  it("reads once for two sections of the same read, and not at all for one the person hid", async () => {
    const linear = vi.fn(async () => ({ rows: [] }));
    const load = vi.fn(async () => pullRequestView([]));
    const automations = automationClient();
    const readResources = vi.fn(async () => ({ status: "refused" as const }));
    const sources = homeSources({
      pullRequests: { ...homeSources().pullRequests, load },
      issues: { loadOpenLinearIssues: linear, onPickIssue: vi.fn() },
      automations: { client: automations, onOpen: vi.fn(), onOpenAll: vi.fn() },
      computers: {
        ...homeSources().computers,
        hosts: [
          { hostId: "local", name: "This computer", connection: "connected", figuresAllowed: true },
          { hostId: "devbox", name: "Devbox", connection: "connected", figuresAllowed: true },
        ],
        readResources,
      },
    });
    // A section whose read this window cannot make stands first and stops none after it.
    const both = renderSections(
      ["usage", "open-issues", "new-issues", "pull-requests", "ci-failures"],
      sources,
      { arranged: true },
    );
    await waitFor(() => expect(section("new-issues").dataset.state).toBe("empty"));
    await waitFor(() => expect(section("ci-failures").dataset.state).toBe("empty"));
    expect(linear).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(1);
    expect(automations.list).toHaveBeenCalledTimes(1);
    expect(readResources).not.toHaveBeenCalled();
    both.unmount();

    linear.mockClear();
    load.mockClear();
    vi.mocked(automations.list).mockClear();
    renderSections(["recent-work"], sources);
    await settled();
    expect(linear).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(automations.list).not.toHaveBeenCalled();
  });

  it("keeps the last answer drawn while Refresh reads again, the board's too", async () => {
    const user = userEvent.setup();
    const second = deferred<CodeProjectPullRequestView>();
    const load = vi
      .fn<() => Promise<CodeProjectPullRequestView>>()
      .mockResolvedValueOnce(pullRequestView([pullRequest(1)]))
      .mockReturnValueOnce(second.promise);
    const reread = vi.fn();
    renderPage(
      homeSources({
        board: { ...homeSources().board, reread },
        pullRequests: { ...homeSources().pullRequests, load },
      }),
      { ...NO_CHOICES, sections: [{ id: "pull-requests", column: "main" }] },
    );
    await screen.findByRole("region", { name: "Pull requests" });
    expect(rowTitles("pull-requests")).toEqual(["Pull request 1"]);

    await user.click(screen.getByRole("button", { name: "Refresh Home" }));

    expect(load).toHaveBeenCalledTimes(2);
    expect(reread).toHaveBeenCalledTimes(1);
    expect(rowTitles("pull-requests")).toEqual(["Pull request 1"]);
    expect(section("pull-requests")).not.toHaveAttribute("aria-busy");
    expect(section("pull-requests").querySelector(".skeleton")).toBeNull();

    await act(async () => {
      second.resolve(pullRequestView([pullRequest(1), pullRequest(2)]));
      await second.promise;
    });
    expect(rowTitles("pull-requests")).toEqual(["Pull request 1", "Pull request 2"]);
  });

  it("keeps a list's rows in their places while the pointer is over it", async () => {
    const user = userEvent.setup();
    const chat = (index: number) => listedThread(index, {}, "chat");
    const withThreads = (threads: ReadonlyArray<ReturnType<typeof listedThread>>) =>
      homeSources({ recentWork: { ...homeSources().recentWork, threads } });
    const { rerenderSections } = renderSections(["recent-work"], withThreads([chat(1), chat(2)]));
    expect(rowTitles("recent-work")).toEqual(["Task 1", "Task 2"]);

    await user.hover(within(section("recent-work")).getByRole("list"));
    // Task 1 settles elsewhere and Task 0 arrives, newer than both.
    rerenderSections(["recent-work"], withThreads([chat(0), chat(2)]));
    expect(rowTitles("recent-work")).toEqual(["Task 1", "Task 2", "Task 0"]);
    expect(section("recent-work").querySelector('[data-row-id$="thread-1"]')).toHaveAttribute(
      "data-settled",
    );

    await user.unhover(within(section("recent-work")).getByRole("list"));
    expect(rowTitles("recent-work")).toEqual(["Task 0", "Task 2"]);
  });

  /** Needs you listing these approvals, as the window's shared read hands them over. */
  function waitingOn(
    requests: ReadonlyArray<ThreadPendingRequest>,
    options: { readonly read?: number; readonly execute?: () => Promise<void> } = {},
  ): Partial<HomeReadSources> {
    return {
      needsYou: {
        pendingRequestClient: { list: vi.fn() },
        answerClients: { workRequestClient: { execute: options.execute ?? vi.fn() } },
        shared: {
          read: {
            status: "ready",
            requests,
            workflowQuestions: [],
            asks: [],
            lostOfferModes: new Set(),
            read: options.read ?? 1,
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
    };
  }

  it("says once under the rows that a computer could not be asked, however many sections show them", () => {
    const { needsYou } = waitingOn([workApproval()]);
    if (needsYou === undefined) throw new Error("The window reads no requests.");
    const mine: HomeCustomWidget = {
      id: "custom:mine",
      kind: "read",
      title: "Mine",
      icon: "request",
      read: "waiting-requests",
      sizes: ["wide"],
      defaultSize: "wide",
    };
    renderSections(
      ["needs-you", mine.id],
      homeSources({ needsYou: { ...needsYou, pairedRequestsUnavailable: true } }),
      { customWidgets: [mine] },
    );
    expect(drawn()).toEqual(["needs-you", mine.id]);
    expect(notes()).toEqual(["Octant could not check every computer for what waits for you."]);
  });

  it("claims under its title that nothing waits only when every computer was asked", () => {
    const { needsYou } = waitingOn([]);
    if (needsYou === undefined) throw new Error("The window reads no requests.");
    const { rerenderPage } = renderPage(homeSources({ needsYou }), NO_CHOICES);
    expect(screen.getByText(/Nothing needs you right now\./)).toBeVisible();
    const partial = { ...needsYou, pairedRequestsUnavailable: true };
    rerenderPage(homeSources({ needsYou: partial }), NO_CHOICES);
    expect(screen.queryByText(/Nothing needs you/)).toBeNull();
  });

  it("keeps an answered request's row in its place until the pointer leaves the section", async () => {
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
      homeSources(waitingOn(requests, { read, execute }));
    const requestTitles = () =>
      [...section("needs-you").querySelectorAll<HTMLElement>(".home-section__row")].map(
        (row) => row.querySelector(".pending-request__title")?.textContent ?? "",
      );
    const { rerenderSections } = renderSections(
      ["needs-you"],
      waiting([approval(1), approval(2)], 1),
    );
    expect(requestTitles()).toEqual(["Report 1", "Report 2"]);

    await user.hover(within(section("needs-you")).getByRole("list"));
    const first = screen.getByRole("group", { name: "Report 1 is waiting for you" });
    await user.click(within(first).getByRole("button", { name: "Allow once" }));
    expect(execute).toHaveBeenCalledTimes(1);
    // The window's next read no longer lists the answered request.
    rerenderSections(["needs-you"], waiting([approval(2)], 2));

    expect(requestTitles()).toEqual(["Report 1", "Report 2"]);
    const answered = screen.getByRole("group", { name: "Report 1 is waiting for you" });
    expect(answered.closest(".home-section__row")).toHaveAttribute("data-settled");
    expect(within(answered).getByRole("status")).toHaveTextContent("Allowed here");
    expect(within(answered).queryByRole("button", { name: "Allow once" })).toBeNull();

    // The answer the pointer pressed has left the row, so the pointer now
    // rests on the list itself before it leaves.
    await user.hover(within(section("needs-you")).getByRole("list"));
    await user.unhover(within(section("needs-you")).getByRole("list"));
    expect(requestTitles()).toEqual(["Report 2"]);
  });

  describe("what waits, works and finished before what did not", () => {
    const recent = {
      ...homeSources().recentWork,
      threads: [listedThread(9, { title: "Yesterday's draft" }, "chat")],
    };
    const finished = {
      finished: {
        ...homeSources().finished,
        threads: [listedThread(1, { title: "Rename the token helper", unread: true })],
      },
    };
    const ORDER = ["needs-you", "working-now", "finished", "recent-work"];

    it("draws Recent work only while nothing waits, works or has finished", () => {
      const { rerenderSections } = renderSections(ORDER, homeSources({ recentWork: recent }));
      expect(drawn()).toEqual(["recent-work"]);

      rerenderSections(
        ORDER,
        homeSources({
          recentWork: recent,
          workingNow: {
            ...homeSources().workingNow,
            threads: [listedThread(1, { activity: "working" })],
          },
        }),
      );
      expect(drawn()).toEqual(["working-now"]);

      rerenderSections(ORDER, homeSources({ recentWork: recent, ...finished }));
      expect(drawn()).toEqual(["finished"]);

      rerenderSections(ORDER, homeSources({ recentWork: recent, ...waitingOn([workApproval()]) }));
      expect(drawn()).toEqual(["needs-you"]);
    });

    it("leaves Recent work to the sidebar while that lists the person's threads", () => {
      const listed = homeSources({ recentWork: { ...recent, listedInSidebar: true } });
      const { rerenderSections } = renderSections(ORDER, listed);
      expect(drawn()).toEqual([]);

      rerenderSections(ORDER, listed, { arranged: true });
      expect(
        within(section("recent-work")).getByText(
          "Your latest threads show here when Home is empty and the sidebar is hidden.",
        ),
      ).toBeVisible();
    });

    it("draws what finished at once, from the window's own rows, before the board has answered", () => {
      const board = { ...homeSources().board, status: "loading" as const };
      renderSections(["finished"], homeSources({ ...finished, board }));
      expect(rowTitles("finished")).toEqual(["Rename the token helper"]);
    });

    it("lists a finished thread that a request also waits in, as the sidebar still counts it", () => {
      const request = workApproval();
      renderSections(
        ["needs-you", "finished"],
        homeSources({
          ...waitingOn([request]),
          finished: {
            ...finished.finished,
            threads: [
              listedThread(
                1,
                { threadId: String(request.threadId), title: "Asks at its end" },
                "work",
              ),
            ],
          },
        }),
      );
      expect(drawn()).toEqual(["needs-you", "finished"]);
    });

    it("calls the page quiet, for the drawn ground, only when nothing waits, works or finished", () => {
      const quiet = () => document.querySelector(".home-columns")?.hasAttribute("data-quiet");
      const { rerenderSections } = renderSections(ORDER, homeSources());
      expect(quiet()).toBe(true);

      rerenderSections(ORDER, homeSources(), { counts: { needYou: 0, working: 1, finished: 0 } });
      expect(quiet()).not.toBe(true);
      rerenderSections(ORDER, homeSources(finished));
      expect(quiet()).toBe(false);
      rerenderSections(ORDER, homeSources(), { arranged: true });
      expect(quiet()).toBe(false);
    });
  });

  it("waits for the Your repositories and Branches with work to push fetches before reporting answered", async () => {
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

    renderSections(
      ["your-repositories", "branches-to-push"],
      homeSources({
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
      }),
      { onAnswered },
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

  it("shows only Octant's own widgets until the person arranges Home", () => {
    const widgets = new Set(octantHomeWidgets().map((widget) => widget.id));
    for (const { id } of homeSectionsOf(NO_CHOICES)) expect(widgets).toContain(id);
  });
});

describe("Home's numbers", () => {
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

  /** The strip's lines as they are read. */
  function lines(): ReadonlyArray<string | null | undefined> {
    return [...section("activity").querySelectorAll<HTMLElement>(".home-figure")].map(
      (line) => (line.querySelector("button") ?? line).querySelector("span")?.textContent,
    );
  }

  const thisWeek = (read: ActivityReadSource["read"]) => ({
    read,
    choice: { sharedRange: { kind: "this-week" }, source: "github", pins: [] } as const,
    onOpenThread: vi.fn(),
    weekStartsOn: WEEK_STARTS_ON,
  });

  it("shows the plan's windows from the window's one usage reading, tightest first and four at most", async () => {
    const user = userEvent.setup();
    const onOpenUsage = vi.fn();
    const usage = planUsage([
      { name: "Personal", windows: { five_hour: 0.2, seven_day: 0.5 } },
      { name: "Team", windows: { five_hour: 0.9, seven_day: 0.1 } },
      { name: "Spare", windows: { five_hour: 0.05 } },
    ]);
    render(
      <PlanUsageProvider client={usage.client} instances={usage.instances}>
        <RailAccount
          onOpenNavigator={vi.fn()}
          onOpenSettings={vi.fn()}
          profile={defaultShellSettings().userProfile}
        />
        {sectionsView(["usage"], homeSources({ onOpenUsage }))}
      </PlanUsageProvider>,
    );

    await screen.findByRole("region", { name: "Plan limits" });
    // Highest use first, each window named with its account while there are two.
    expect(
      within(section("usage"))
        .getAllByRole("meter")
        .map(
          (meter) => `${meter.getAttribute("aria-label")}: ${meter.getAttribute("aria-valuetext")}`,
        ),
    ).toEqual([
      "Team · 5h: 10% left",
      "Personal · Week: 50% left",
      "Personal · 5h: 80% left",
      "Team · Week: 90% left",
    ]);
    // The rail's ring and the section read the one snapshot the window holds.
    expect(usage.list).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "See all of Plan limits" }));
    expect(onOpenUsage).toHaveBeenCalledOnce();
  });

  it("wraps a plan window's name and never cuts it, for its end tells two weeks of one account apart", () => {
    const sections = readFileSync(resolve(import.meta.dirname, "home-sections.css"), "utf8");
    const caption = /\.home-meter__caption \{([^}]*)\}/.exec(sections)?.[1];
    expect(caption).toContain("overflow-wrap: anywhere;");
    expect(caption).not.toMatch(/ellipsis|nowrap|overflow: hidden/);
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
        {sectionsView(["usage"], homeSources())}
      </PlanUsageProvider>,
    );

    await screen.findByRole("region", { name: "Plan limits" });
    const meters = within(section("usage")).getAllByRole("meter");
    const spent = meters.find((meter) => meter.getAttribute("data-level") === "spent");
    const ok = meters.find((meter) => meter.getAttribute("data-level") === "ok");
    expect(spent).toBeDefined();
    expect(ok).toBeDefined();
    expect(spent?.getAttribute("aria-valuetext")).toBe("Limit reached");
    expect(spent).toHaveAccessibleDescription(/Resets in/);
    expect(spent?.getAttribute("aria-valuenow")).toBe("0");
    const drawn = (meter: HTMLElement | undefined) =>
      meter?.querySelector<HTMLElement>(".dot-meter")?.style.getPropertyValue("--dot-meter-share");
    expect(drawn(spent)).toBe("0");
    expect(ok?.getAttribute("aria-valuenow")).toBe("65");
    expect(drawn(ok)).toBe("0.65");
  });

  const TURNS_CHART: HomeCustomWidget = {
    id: "custom:turns",
    kind: "read",
    title: "Turns by hour",
    icon: "chart",
    sizes: ["wide"],
    defaultSize: "wide",
    read: "turns-by-hour",
    view: { piece: "chart", series: "turns" },
  };

  it("draws today's turns in the person's own hours for a widget that asks for a chart", async () => {
    const diagnostics = vi.fn(async () =>
      turnsReport([
        { at: todayAt(9, 10), stopReason: "end-of-turn" },
        { at: todayAt(9, 40), stopReason: "failed" },
        { at: todayAt(9, 50), stopReason: "end-of-turn" },
        { at: todayAt(14, 5), stopReason: "end-of-turn" },
      ]),
    );
    renderSections([TURNS_CHART.id], homeSources({ turns: { client: { diagnostics } } }), {
      customWidgets: [TURNS_CHART],
    });

    const chart = await screen.findByRole("region", { name: /^Turns by hour/ });
    const table = within(chart).getByRole("table", { name: "Turns today by hour" });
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
    const current = within(chart).getByRole("img", { current: "time" });
    expect(current).toHaveAttribute("tabindex", "0");
    const user = userEvent.setup();
    current.focus();
    await user.keyboard("{Home}{ArrowRight>9/}");
    expect(document.activeElement).toHaveAccessibleName(`${hour.format(todayAt(9))} · 3 turns`);
    expect(await screen.findByRole("tooltip", { name: /3 turns/ })).toBeVisible();
    expect(within(chart).getByText("4", { selector: ".home-chart__total" })).toBeVisible();
  });

  it("says today's turns and the week's counts in one strip, without zeros, and opens their records", async () => {
    const user = userEvent.setup();
    const calls: ActivityQuery[] = [];
    const read = vi.fn(async (query: ActivityQuery) => {
      calls.push(query);
      if (query.kind !== "read") return activityView();
      if (query.card === "runs") {
        return activityView({ source: "octant", count: 5, comparisonCount: undefined });
      }
      return query.card === "issues-closed"
        ? activityView({ count: 0, records: [], nextOffset: undefined })
        : query.card === "releases-published"
          ? activityView({ status: "unavailable", reason: "not-recorded", records: [] })
          : activityView();
    });
    renderSections(
      ["activity"],
      homeSources({
        activity: thisWeek(read),
        turns: {
          client: {
            diagnostics: async () =>
              turnsReport([
                { at: todayAt(9, 10), stopReason: "end-of-turn" },
                { at: todayAt(9, 40), stopReason: "failed" },
              ]),
          },
        },
      }),
    );

    expect(await screen.findByRole("region", { name: "Today and this week" })).toBeVisible();
    await waitFor(() =>
      expect(lines()).toEqual([
        "2 turns today, 1 failed",
        "2 pull requests merged",
        "5 successful runs",
      ]),
    );
    expect(section("activity")).not.toHaveTextContent(/\b0\b|[–—]/);
    expect(calls.map((query) => (query.kind === "read" ? query.current.from : ""))).toEqual(
      Array.from({ length: 4 }, () => weekStart()),
    );
    const merged = within(section("activity")).getByRole("button", {
      name: "2 pull requests merged. Show records",
    });
    // Where it was read and how it compares stay a hover away and are spoken.
    expect(merged.closest("li")).toHaveAttribute("title", "Your GitHub account · +1 vs last week");
    expect(within(section("activity")).getByText("+1 vs last week")).toHaveClass("sr-only");

    await user.click(merged);
    const dialog = await screen.findByRole("dialog", { name: /Pull requests merged/ });
    expect(within(dialog).getByText("Ship the panel")).toBeVisible();
  });

  it("draws no strip for a day and a week with nothing in them", async () => {
    const read = vi.fn(async () => activityView({ count: 0, records: [], nextOffset: undefined }));
    const { rerenderSections } = renderSections(
      ["activity"],
      homeSources({ activity: thisWeek(read) }),
    );
    await waitFor(() => expect(read).toHaveBeenCalledTimes(4));
    await settled();
    expect(drawn()).toEqual([]);
    expect(notes()).toEqual([]);

    // A period the person picked keeps the strip, and with it the way back.
    const lastMonth = { sharedRange: { kind: "last-month" }, source: "github", pins: [] } as const;
    rerenderSections(
      ["activity"],
      homeSources({ activity: { ...thisWeek(read), choice: lastMonth } }),
    );
    expect(await screen.findByText("Nothing recorded in this period.")).toBeVisible();
    expect(screen.getByRole("region", { name: "Today and last month" })).toBeVisible();
  });

  it("says once that the counts could not be read, under what the strip still knows of today", async () => {
    const read = vi.fn(async () => {
      throw new Error("offline");
    });
    renderSections(
      ["activity"],
      homeSources({
        activity: thisWeek(read),
        turns: {
          client: {
            diagnostics: async () => turnsReport([{ at: todayAt(9), stopReason: "end-of-turn" }]),
          },
        },
      }),
    );
    expect(await screen.findByText("Octant could not read your activity.")).toBeVisible();
    expect(notes()).toHaveLength(1);
    expect(lines()).toEqual(["1 turn today"]);
  });

  it("renders a pinned Canvas block read-only in its section and opens its source Canvas", async () => {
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

    renderSections([customWidget.id], homeSources({ canvas: { client: { get }, onOpenCanvas } }), {
      customWidgets: [customWidget],
    });

    const pinned = await screen.findByRole("region", { name: "Volume" });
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

  it("says why a pinned Canvas block cannot be shown: on Home where there is a next step, else in Customize", async () => {
    const user = userEvent.setup();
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
    const options = { customWidgets: [widget] };
    const reading = (get: CanvasClient["get"], onOpenCanvas?: () => void) =>
      homeSources({
        canvas: { client: { get }, ...(onOpenCanvas === undefined ? {} : { onOpenCanvas }) },
      });

    // A Canvas this window may not read: no step to offer, so only Customize says it.
    const refused = reading(async () => ({ kind: "unauthorized", canvasId }));
    const unauthorized = renderSections([widget.id], refused, options);
    await settled();
    expect(drawn()).toEqual([]);
    expect(notes()).toEqual([]);
    unauthorized.unmount();
    const arranged = renderSections([widget.id], refused, { ...options, arranged: true });
    expect(
      await within(section(widget.id)).findByText(
        "This artifact is not authorized in this window.",
      ),
    ).toBeVisible();
    arranged.unmount();

    // The block has gone from a Canvas that still opens.
    const onOpenCanvas = vi.fn();
    const missing = renderSections(
      [widget.id],
      reading(
        async () => ({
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
        }),
        onOpenCanvas,
      ),
      options,
    );
    expect(
      await screen.findByText("Deleted chart: This artifact block is no longer in the artifact."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open artifact" }));
    expect(onOpenCanvas).toHaveBeenCalledOnce();
    missing.unmount();

    const onRefresh = vi.fn();
    renderSections(
      [widget.id],
      reading(async () => {
        throw new Error("offline");
      }),
      { ...options, onRefresh },
    );
    expect(
      await screen.findByText("Deleted chart: Octant could not read this artifact."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });
});

describe("Home's stylesheet", () => {
  const surface = readFileSync(resolve(import.meta.dirname, "../../styles/surface.css"), "utf8");

  function rule(selector: string, within = surface): string {
    const from = within.indexOf(`\n${selector} {`);
    expect(from, `${selector} has a rule`).toBeGreaterThanOrEqual(0);
    return within.slice(from, within.indexOf("}", from));
  }

  it("lays the side column beside the work by the page's own width, and under it where that is narrow", () => {
    expect(rule(".home-page > .surface__body > .surface__inner")).toMatch(
      /container:\s*home-page \/ inline-size/,
    );
    expect(rule(".home-columns")).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\)/);
    const wide = surface.split("@container home-page (width >= ").slice(1);
    expect(wide.map((from) => from.slice(0, from.indexOf("\n}"))).join("\n")).toMatch(
      /\.home-columns\[data-columns="both"\] \{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) clamp\(280px, 32%, 420px\)/,
    );
  });

  it("lets a line hold one, two or four sections by the main column's own width", () => {
    expect(rule(".home-columns__main")).toMatch(/container:\s*home-main \/ inline-size/);
    const holds = [...surface.matchAll(/--oct-home-line:\s*(\d)/g)].map(([, count]) => count);
    expect(holds).toEqual(["1", "2", "4"]);
    const limits = (container: string, property: string) =>
      [...surface.matchAll(/@container (home-\w+) \(width >= max\((\d+)px[^{]*\{([\s\S]*?)\n\}/g)]
        .filter(([, name, , rules = ""]) => name === container && rules.includes(`${property}:`))
        .map(([, , limit]) => Number(limit));
    expect(limits("home-main", "--oct-home-line")).toEqual([680, 1120]);
    // With nothing beside it the main column has the page's width, and the same limits.
    expect(limits("home-page", "--oct-home-line-alone")).toEqual([680, 1120]);
    const alone = [...surface.matchAll(/--oct-home-line-alone:\s*(\d)/g)].map(([, count]) => count);
    expect(alone).toEqual(["1", "2", "4"]);
  });

  it("draws a line for every place a section can land, and takes a drop in the page's margins", () => {
    const arrange = readFileSync(resolve(import.meta.dirname, "home-arrange.css"), "utf8");
    const edges = {
      place: "border-width",
      before: "border-inline-start-width",
      after: "border-inline-end-width",
      above: "border-block-start-width",
      below: "border-block-end-width",
    } satisfies Record<Exclude<HomeDropMark["at"], "end">, string>;
    for (const [at, edge] of Object.entries(edges)) {
      const line = rule(`.home-section[data-drop-target="${at}"]::after`, arrange);
      expect(line).toMatch(new RegExp(`\\s${edge}: 2px;`));
    }
    expect(rule('.home-columns__end[data-drop-target="true"]', arrange)).toMatch(/outline: 2px/);
    // The grip hangs there, so a drag straight down by it never leaves the columns.
    expect(rule(".home-columns:has(.home-columns__end)", arrange)).toMatch(
      /margin-inline: calc\(var\(--oct-surface-gutter\) \* -1\)[^;]*;\s*padding-inline: var\(--oct-surface-gutter\)/,
    );
  });

  it("draws a section as one slim heading bar over plain rows, never as a card", () => {
    const box = rule(".home-section");
    expect(box).not.toMatch(/(^|\s)(border|background|box-shadow|border-radius|height):/);
    const head = rule(":is(.page-section__head, .home-section__head)");
    expect(head).toMatch(/background:\s*var\(--oct-fill-4\)/);
    expect(head).not.toMatch(/border-bottom/);
    // The outline and the page take a row's height from one rule.
    expect(rule(".home-section__row")).toMatch(/min-height:\s*calc\(var\(--oct-row-h\) \+/);
    expect(rule('.home-section__row[data-lines="two"]')).toMatch(
      /min-height:\s*calc\(var\(--oct-row-two-h\) \+/,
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

  it("a nested-group merge request opens from Pull requests and from CI failures on its own host", async () => {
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
    renderSections(
      ["pull-requests", "ci-failures"],
      homeSources({
        pullRequests: {
          ...homeSources().pullRequests,
          load,
          onOpenRow,
          gitlab: { forges: ["gitlab"], logins },
        },
        failingChecks: { ...homeSources().failingChecks, onStartFix },
      }),
    );

    const yours = await screen.findByRole("region", { name: "Pull requests" });
    await userEvent.click(within(yours).getByText("Read merge requests"));
    expect(onOpenRow).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: acmeProject,
        forge: "gitlab",
        repositoryOwner: "acme/platform",
        repositoryName: "app",
        number: 12,
      }),
    );
    expect(within(yours).getByText("Failing · app")).toBeVisible();
    expect(within(yours).getByText("!12")).toBeVisible();
    // Grace's GitHub pull request is not Ada's, and the mirror's is not Grace's there.
    expect(within(yours).queryByText("Pull request 3")).toBeNull();
    expect(within(yours).queryByText("Someone else's mirror")).toBeNull();

    const failures = section("ci-failures");
    expect(await within(failures).findByText("!12")).toBeVisible();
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
        <HomeSection
          emptySentence="No pull requests."
          id="pull-requests"
          name="Pull requests"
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
          view={{ piece: "list" }}
        />
      </PullRequestActionsContext>,
    );
    expect(screen.getByRole("button", { name: "More for merge request !12" })).toBeVisible();
  });

  it("lists GitLab's merge requests while GitHub is off", async () => {
    const off = { status: "unavailable", sentence: "GitHub is off." } as const;
    renderSections(
      ["pull-requests"],
      homeSources({
        pullRequests: {
          ...homeSources().pullRequests,
          availability: off,
          load: async () => gitlabView(),
          gitlab: { forges: ["gitlab"], logins: async () => new Map([["code.acme.io", "grace"]]) },
        },
      }),
    );
    expect(await screen.findByText("Read merge requests")).toBeVisible();
    expect(screen.queryByText("GitHub is off.")).toBeNull();
  });
});
