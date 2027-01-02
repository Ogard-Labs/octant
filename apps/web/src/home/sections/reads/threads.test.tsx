import { decodeUtcTimestamp } from "@octant/contracts";
import {
  AgentRunClientFailure,
  type AgentRunClient,
} from "@octant/client-runtime/agent-run-client";
import type { AgentRunCenterSummary } from "@octant/contracts";
import type { HomeSections } from "@octant/contracts/shell";
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ThreadNavigationItem } from "../../../shell/navigationModel";
import { HomeSectionsView } from "../HomeSectionsView";
import { codeBoardCard, workBoardCard } from "../../../threadBoard/boardCards.test-fixtures";
import {
  boardEntry,
  findSection,
  homeSources,
  NOW,
  renderSection,
} from "../HomeSectionsView.test-fixtures";
import { boardFactsByThread } from "../../workingNow";
import { useFinishedThreadsReading } from "./finished";
import type { HomeReadSources } from "./sources";
import {
  usePinnedThreadsReading,
  useRecentThreadsReading,
  useWorkingThreadsReading,
} from "./threads";
import { absoluteDay } from "../../../lib/relativeTime";

function thread(index: number, overrides: Partial<ThreadNavigationItem> = {}) {
  return {
    mode: "code" as const,
    thread: {
      threadId: `thread-${String(index)}`,
      title: `Task ${String(index)}`,
      activity: "working" as const,
      updatedAt: new Date(NOW - index * 60_000).toISOString(),
      ...overrides,
    },
  };
}

function working(overrides: Partial<HomeReadSources["workingNow"]> = {}): HomeReadSources {
  const sources = homeSources();
  return { ...sources, workingNow: { ...sources.workingNow, ...overrides } };
}

function client(items: ReadonlyArray<unknown>): AgentRunClient {
  return {
    center: vi.fn(async () => ({ items })),
  } as unknown as AgentRunClient;
}

/** The host's board answering with these cards. */
function board(
  cards: ReadonlyArray<Parameters<typeof boardEntry>[0]>,
  overrides: Partial<HomeReadSources["board"]> = {},
): Pick<HomeReadSources, "board"> {
  return { board: { ...homeSources().board, entries: cards.map(boardEntry), ...overrides } };
}

const ONE_ID = "00000000-0000-4000-8000-000000007101";

describe("a row the host's board has filled in", () => {
  const card = codeBoardCard("01", "On the board", {
    executing: true,
    planProgress: { kind: "present", done: 2, total: 5 },
  });
  const onBoard = { threadId: String(card.threadId), title: "On the board" };
  const chat = { mode: "chat" as const, thread: thread(2, { activity: "idle" }).thread };
  const base = homeSources();

  it.each([
    [
      "Working",
      useWorkingThreadsReading,
      [card],
      {
        workingNow: {
          ...base.workingNow,
          boardFacts: boardFactsByThread([card]),
          threads: [thread(1, onBoard), thread(2)],
        },
      },
    ],
    [
      "Finished",
      useFinishedThreadsReading,
      [card],
      { finished: { ...base.finished, threads: [thread(1, onBoard), chat] } },
    ],
    [
      "Recent work",
      useRecentThreadsReading,
      [codeBoardCard("01", "On the board", { lastMeaningfulActivityAt: null })],
      {
        recentWork: {
          ...base.recentWork,
          threads: [thread(1, { ...onBoard, activity: "idle" }), chat],
        },
      },
    ],
    [
      "Pinned threads",
      usePinnedThreadsReading,
      [card],
      {
        pinnedThreads: {
          ...base.pinnedThreads,
          threads: [
            { ...onBoard, pinned: true, lifecycle: "active" },
            { threadId: "thread-2", title: "Not on it", pinned: true, lifecycle: "active" },
          ],
        },
      },
    ],
  ] as const)(
    "says when that was once the board fails, and no other row does: %s",
    (_, useReading, cards, sources) => {
      const keptFrom = (state: Partial<HomeReadSources["board"]>) => {
        const { result } = renderHook(() =>
          useReading({ ...base, ...board(cards, state), ...sources }),
        );
        if (result.current.status !== "ready") throw new Error("The list did not answer.");
        return new Map(result.current.rows.map((row) => [row.title, row.keptFrom]));
      };
      const failed = keptFrom({ status: "failed", readAt: 1_000 });
      expect(failed.get("On the board")).toBe(1_000);
      expect([...failed.values()].filter((at) => at !== undefined)).toHaveLength(1);
      expect(failed.size).toBe(2);
      expect([...keptFrom({ status: "ready", readAt: 1_000 }).values()]).toEqual([
        undefined,
        undefined,
      ]);
    },
  );
});

describe("Recent work on Home", () => {
  it("merges conversations with the board's checkout threads and opens each kind even with one id", async () => {
    const user = userEvent.setup();
    const openEntry = vi.fn();
    const openThread = vi.fn();
    const base = homeSources();
    const chat = {
      mode: "chat" as const,
      thread: thread(1, { title: "Trip", activity: "idle", threadId: ONE_ID }).thread,
    };
    const work = {
      mode: "work" as const,
      thread: thread(3, { title: "Brief", activity: "idle", threadId: ONE_ID }).thread,
    };
    const code = codeBoardCard("01", "Build", {
      status: "ready",
      statusReason: "idle-unmet-delivery",
      lastMeaningfulActivityAt: new Date(NOW - 2 * 60_000).toISOString(),
    });

    renderSection("recent-work", {
      ...base,
      ...board([code], { onOpenEntry: openEntry }),
      recentWork: {
        ...base.recentWork,
        threads: [work, thread(2, { title: "Build", activity: "idle", threadId: ONE_ID }), chat],
        onOpenThread: openThread,
      },
    });
    const section = await findSection("Recent work");
    expect(
      [...section.querySelectorAll(".home-section__row-title")].map((el) => el.textContent),
    ).toEqual(["Trip", "Build", "Brief"]);
    await user.click(within(section).getByRole("button", { name: /Trip/ }));
    await user.click(within(section).getByRole("button", { name: /Build/ }));
    await user.click(within(section).getByRole("button", { name: /Brief/ }));
    expect(openThread).toHaveBeenNthCalledWith(1, chat);
    expect(openThread).toHaveBeenNthCalledWith(2, work);
    expect(openEntry).toHaveBeenCalledExactlyOnceWith(boardEntry(code));
  });

  it("says where a folder thread stands once the board has read it", async () => {
    const base = homeSources();
    renderSection("recent-work", {
      ...base,
      ...board([
        workBoardCard("01", "Tidy the inbox", { status: "ready", statusReason: "interrupted" }),
      ]),
      recentWork: {
        ...base.recentWork,
        threads: [
          {
            mode: "work",
            thread: thread(3, { title: "Tidy the inbox", activity: "idle", threadId: ONE_ID })
              .thread,
          },
        ],
      },
    });
    expect(within(await findSection("Recent work")).getByText("Paused")).toBeVisible();
  });

  it("leaves out threads that run or wait, and those put away", async () => {
    const base = homeSources();
    const chat = (index: number, overrides: Partial<ThreadNavigationItem>) => ({
      mode: "chat" as const,
      thread: thread(index, { activity: "idle", ...overrides }).thread,
    });
    renderSection("recent-work", {
      ...base,
      recentWork: {
        ...base.recentWork,
        threads: [
          chat(1, { activity: "working" }),
          chat(2, { activity: "attention" }),
          chat(3, { awaitingKind: "approval" }),
          chat(4, { shelf: "completed" }),
          chat(5, {}),
        ],
      },
    });
    const section = await findSection("Recent work");
    expect(
      [...section.querySelectorAll(".home-section__row-title")].map((el) => el.textContent),
    ).toEqual(["Task 5"]);
  });

  it("says the read failed when the board was refused and nothing else is known", async () => {
    renderSection("recent-work", { ...homeSources(), ...board([], { status: "failed" }) });
    expect(await screen.findByText("Octant could not read your recent threads.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });
});

describe("Working on Home", () => {
  it("says in Customize that nothing is running", async () => {
    renderSection("working-now", working({ threads: [thread(1, { activity: "idle" })] }), {
      arranged: true,
    });
    const section = await findSection("Working");

    expect(within(section).getByText("Nothing is working right now.")).toBeVisible();
    expect(within(section).queryByText("Task 1")).toBeNull();
  });

  it("lists a running thread with its current step and when it last moved", async () => {
    renderSection(
      "working-now",
      working({
        threads: [thread(4, { providerInstanceId: "p1", projectId: "project-1" })],
        providers: new Map([["p1", { displayName: "Codex", driverKind: "codex" }]]),
        projectNames: new Map([["project-1", "octant"]]),
        boardFacts: new Map([["thread-4", { step: "Running the web tests" }]]),
      }),
    );
    const section = await findSection("Working");

    const row = within(section).getByRole("button", { name: /Task 4/ });
    expect(row).toHaveTextContent("Running the web tests");
    expect(row.querySelector(".home-section__row-project")).toHaveTextContent("octant");
    expect(section.querySelector(".home-section__since")).toHaveTextContent("4mLast active 4m");
  });

  it("shows the running command and how long the turn has really run", async () => {
    renderSection(
      "working-now",
      working({
        threads: [
          thread(1, {
            turnStartedAt: new Date(NOW - 7 * 60_000).toISOString(),
            liveStep: { kind: "tool", tool: "Command", argument: "bun run test" },
          }),
        ],
      }),
    );

    const row = await screen.findByRole("button", { name: /Task 1/ });
    expect(row).toHaveTextContent("Command: bun run test");
    const since = row.closest("li")?.querySelector(".home-section__since");
    expect(since).toHaveTextContent("7mWorking for 7m");
  });

  it("says what a turn waits for in the word its state has everywhere", async () => {
    renderSection(
      "working-now",
      working({
        threads: [
          thread(1, {
            turnStartedAt: new Date(NOW - 60_000).toISOString(),
            liveStep: { kind: "waiting", reason: "approval" },
          }),
        ],
      }),
    );

    expect(await screen.findByRole("button", { name: /Task 1/ })).toHaveTextContent("Needs you");
  });

  it("falls back to the Project name when the host reports no step, and names a remote host", async () => {
    renderSection(
      "working-now",
      working({
        threads: [thread(1, { projectId: "project-1" })],
        projectNames: new Map([["project-1", "octant"]]),
        host: "Studio Mac",
      }),
    );

    const row = await screen.findByRole("button", { name: /Task 1/ });
    expect(row).toHaveTextContent("Studio Mac");
    expect(row.querySelector(".home-section__row-project")).toHaveTextContent("octant");
  });

  it("opens the thread that was clicked", async () => {
    const user = userEvent.setup();
    const onOpenRow = vi.fn();
    renderSection("working-now", working({ onOpenRow, threads: [thread(1), thread(2)] }));

    await user.click(await screen.findByRole("button", { name: /Task 2/ }));

    expect(onOpenRow).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ mode: "code", threadId: "thread-2" }),
    );
  });

  it("draws five rows, says how many there are, and opens Running from See all", async () => {
    const user = userEvent.setup();
    const onOpenRunning = vi.fn();
    renderSection(
      "working-now",
      working({ onOpenRunning, threads: [1, 2, 3, 4, 5, 6, 7].map((index) => thread(index)) }),
    );
    const section = await findSection("Working");

    expect(within(section).getAllByRole("button", { name: /Task \d/ })).toHaveLength(5);
    expect(within(section).getByText("5 of 7")).toBeVisible();
    expect(within(section).getByText("Task 1")).toBeVisible();
    expect(within(section).queryByText("Task 6")).toBeNull();

    await user.click(within(section).getByRole("button", { name: "See all of Working" }));
    expect(onOpenRunning).toHaveBeenCalledTimes(1);
  });

  it("adds agent runs from the AgentRun projection and says how long a run has run", async () => {
    const reader = client([
      {
        runId: "run-1",
        parentThreadId: "resting",
        parentThreadTitle: "Resting thread",
        mode: "code",
        role: "reviewer",
        task: "Review the diff",
        lifecycleStatus: "running",
        route: { executionProviderInstanceId: "p1" },
        createdAt: new Date(NOW - 12 * 60_000).toISOString(),
        updatedAt: new Date(NOW - 60_000).toISOString(),
      },
    ] as unknown as ReadonlyArray<AgentRunCenterSummary>);
    renderSection("working-now", working({ agentRunClient: reader, threads: [thread(1)] }));

    const row = await screen.findByRole("button", { name: /Resting thread/ });
    expect(row).toHaveTextContent("reviewer: Review the diff");
    expect(row.closest("li")).toHaveTextContent("Working for 12m");
    expect(reader.center).toHaveBeenCalledWith({
      status: "active",
      mode: "all",
      limit: 50,
      scope: "host",
    });
  });

  it("asks an older host, which does not know the whole computer's list, for the window's", async () => {
    const reader = {
      center: vi.fn(async (query: { readonly scope?: "host" }) => {
        if (query.scope !== undefined)
          throw new AgentRunClientFailure("invalid", "AgentRun center query is invalid.");
        return { items: [] };
      }),
    } as unknown as AgentRunClient;
    const asked = { status: "active", mode: "all", limit: 50 };
    const { rerenderSection } = renderSection(
      "working-now",
      working({ agentRunClient: reader, runRevision: 0 }),
    );
    await waitFor(() => expect(reader.center).toHaveBeenCalledTimes(2));
    expect(reader.center).toHaveBeenNthCalledWith(1, { ...asked, scope: "host" });
    expect(reader.center).toHaveBeenNthCalledWith(2, asked);

    // The host is known now, so each later read is one request.
    rerenderSection(working({ agentRunClient: reader, runRevision: 1 }));
    await waitFor(() => expect(reader.center).toHaveBeenCalledTimes(3));
    expect(reader.center).toHaveBeenLastCalledWith(asked);
  });

  it("keeps listing threads when the agent run read is refused", async () => {
    const reader = {
      center: vi.fn(async () => {
        throw new Error("refused");
      }),
    } as unknown as AgentRunClient;
    renderSection("working-now", working({ agentRunClient: reader, threads: [thread(1)] }));

    expect(await screen.findByRole("button", { name: /Task 1/ })).toBeVisible();
    await waitFor(() => expect(reader.center).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: /Task 1/ })).toBeVisible();
  });

  it("reads the agent runs again when the thread lists change, and not on its own", async () => {
    const reader = client([]);
    const { rerenderSection } = renderSection(
      "working-now",
      working({ agentRunClient: reader, runRevision: 0 }),
    );
    await waitFor(() => expect(reader.center).toHaveBeenCalledTimes(1));

    rerenderSection(working({ agentRunClient: reader, runRevision: 0 }));
    expect(reader.center).toHaveBeenCalledTimes(1);

    rerenderSection(working({ agentRunClient: reader, runRevision: 1 }));
    await waitFor(() => expect(reader.center).toHaveBeenCalledTimes(2));
  });

  it("shares one agent run read with Computers, and folds a burst of changes into one more", async () => {
    const answers: Array<() => void> = [];
    const reader = {
      center: vi.fn(
        () =>
          new Promise((resolve) => {
            answers.push(() => resolve({ items: [] }));
          }),
      ),
    } as unknown as AgentRunClient;
    const sections: HomeSections = [
      { id: "working-now", column: "main" },
      { id: "computers", column: "main" },
    ];
    const page = (revision: number) => {
      const sources = working({
        agentRunClient: reader,
        runRevision: revision,
        threads: [thread(1)],
      });
      return (
        <HomeSectionsView
          counts={{ needYou: 0, working: 0, finished: 0 }}
          generation={0}
          onRefresh={vi.fn()}
          sections={sections}
          sources={{
            ...sources,
            computers: {
              ...sources.computers,
              hosts: [
                {
                  hostId: "local",
                  name: "This computer",
                  connection: "connected",
                  figuresAllowed: true,
                  runningAgents: 2,
                },
              ],
              agentRunClient: reader,
              runRevision: revision,
              readResources: vi.fn(async () => ({ status: "unavailable" as const })),
            },
          }}
        />
      );
    };
    const { rerender } = render(page(0));
    await findSection("Working");
    await findSection("Computers");
    expect(reader.center).toHaveBeenCalledTimes(1);

    // A streaming Chat reply moves the navigation topics on every delta.
    for (let revision = 1; revision <= 10; revision += 1) rerender(page(revision));
    expect(reader.center).toHaveBeenCalledTimes(1);
    await act(async () => answers.shift()?.());
    await waitFor(() => expect(reader.center).toHaveBeenCalledTimes(2));
    await act(async () => answers.shift()?.());
    expect(reader.center).toHaveBeenCalledTimes(2);
  });
});

describe("Pinned threads on Home", () => {
  it("lists the pinned active threads of every mode, whichever mode is in front, without reading mode-filtered working threads", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    const sources = homeSources({
      mode: "chat",
      workingNow: { ...homeSources().workingNow, modes: ["chat", "work"], threads: [] },
      pinnedThreads: {
        threads: [
          {
            threadId: "code-1",
            title: "Ship Home widgets",
            projectId: "proj-1",
            pinned: true,
            lifecycle: "active",
            executing: true,
            markedDone: true,
            branch: "feature/home-widgets",
            updatedAt: new Date(NOW - 5 * 60_000).toISOString(),
          },
          {
            threadId: "code-2",
            title: "Review release checklist",
            projectId: "proj-2",
            pinned: true,
            lifecycle: "active",
            awaitingInput: true,
            awaitingKind: "approval",
            branch: "release/1.2",
            updatedAt: new Date(NOW - 2 * 60_000).toISOString(),
          },
          {
            threadId: "code-3",
            title: "Unpinned thread",
            projectId: "proj-1",
            pinned: false,
            lifecycle: "active",
            updatedAt: new Date(NOW - 60_000).toISOString(),
          },
          {
            threadId: "code-4",
            title: "Archived pinned thread",
            projectId: "proj-1",
            pinned: true,
            lifecycle: "archived",
            updatedAt: new Date(NOW - 60_000).toISOString(),
          },
          {
            threadId: "code-5",
            title: "Project conversation",
            projectId: "proj-1",
            pinned: true,
            lifecycle: "active",
            projectConversation: true,
            updatedAt: new Date(NOW - 60_000).toISOString(),
          },
          {
            mode: "work",
            threadId: "code-1",
            title: "Weekly brief",
            projectId: "proj-2",
            pinned: true,
            markedDone: true,
            lifecycle: "active",
            updatedAt: new Date(NOW - 8 * 60_000).toISOString(),
          },
          {
            // A text thread filed under no Project names none.
            mode: "chat",
            threadId: "code-1",
            title: "Naming ideas",
            pinned: true,
            lifecycle: "active",
            updatedAt: new Date(NOW - 9 * 60_000).toISOString(),
          },
        ],
        projectNames: new Map([
          ["proj-1", "Octant"],
          ["proj-2", "Docs"],
        ]),
        onOpenThread,
      },
    });

    renderSection("pinned-threads", sources);
    const section = await findSection("Pinned threads");

    const titles = [...section.querySelectorAll(".home-section__row-title")].map(
      (element) => element.textContent,
    );
    expect(titles).toEqual([
      "Review release checklist",
      "Ship Home widgets",
      "Weekly brief",
      "Naming ideas",
    ]);
    // Where it is gives way first, its Project keeps its mark and its name, and
    // its age stands whole at the row's end.
    const facts = [...section.querySelectorAll(".home-section__row-meta")].map((meta) => [
      meta.querySelector(".home-section__row-where")?.textContent,
      meta.querySelector(".home-section__row-project")?.lastChild?.lastChild?.textContent,
      meta.querySelector(".home-section__row-when")?.textContent,
    ]);
    expect(facts).toContainEqual([undefined, "Docs", "8m"]);
    expect(facts).toContainEqual(["release/1.2", "Docs", "2m"]);
    expect(facts).toContainEqual(["feature/home-widgets", "Octant", "5m"]);
    // The glyph, tone and word the sidebar row gives the state.
    const asks = within(section).getByRole("img", { name: "Needs you" });
    expect(asks).toBeVisible();
    expect(asks).toHaveAttribute("data-tone", "held");
    expect(asks).toHaveAttribute("data-glyph", "needs-you");
    const working = within(section).getByRole("img", { name: "Working" });
    expect(working).toBeVisible();
    expect(working).toHaveAttribute("data-tone", "progress");
    expect(working).toHaveAttribute("data-glyph", "spinner");
    expect(within(section).getByRole("img", { name: "Settled" })).toBeVisible();
    expect(within(section).queryByText("Unpinned thread")).toBeNull();
    expect(within(section).queryByText("Archived pinned thread")).toBeNull();
    expect(within(section).queryByText("Project conversation")).toBeNull();

    await user.click(within(section).getByRole("button", { name: /Ship Home widgets/ }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith("code-1", "code");
    // Matching IDs in three modes must still open their own rows.
    await user.click(within(section).getByRole("button", { name: /Weekly brief/ }));
    await user.click(within(section).getByRole("button", { name: /Naming ideas/ }));
    expect(onOpenThread).toHaveBeenNthCalledWith(2, "code-1", "work");
    expect(onOpenThread).toHaveBeenNthCalledWith(3, "code-1", "chat");
  });

  /** A board card for the thread `code-1` pins, on the branch main. */
  const asking = (at: string) =>
    codeBoardCard("01", "Keep the list position", {
      status: "waiting",
      statusReason: "awaiting-input",
      lastMeaningfulActivityAt: at,
      worktree: {
        kind: "available",
        checkoutId: "00000000-0000-4000-8000-0000000071c1",
        path: "/Users/example/octant",
        head: { kind: "branch", name: "main", oid: "a".repeat(40) },
      },
    });

  it("draws a pinned checkout thread the board has read as Recent work draws it, with its state at the row's end", async () => {
    const user = userEvent.setup();
    const onOpenEntry = vi.fn();
    const base = homeSources();
    const card = asking(new Date(NOW - 10 * 60_000).toISOString());
    const projectNames = new Map([[String(card.projectId), "Octant"]]);
    renderSection("pinned-threads", {
      ...base,
      ...board([card], { onOpenEntry }),
      pinnedThreads: {
        threads: [
          {
            threadId: ONE_ID,
            title: "Keep the list position",
            projectId: String(card.projectId),
            pinned: true,
            lifecycle: "active",
            branch: "main",
            updatedAt: new Date(NOW - 60_000).toISOString(),
          },
        ],
        projectNames,
        onOpenThread: vi.fn(),
      },
    });
    const section = await findSection("Pinned threads");

    expect(within(section).getByText("Needs you")).toBeVisible();
    // The age is the thread's own last change, as the sidebar reads it, and
    // stands apart so the chip beside it cuts the branch before the age.
    const meta = section.querySelector(".home-section__row-meta");
    expect(meta?.querySelector(".home-section__row-where")?.textContent).toBe("Octant · main");
    expect(meta?.querySelector(".home-section__row-when")?.textContent).toBe("1m");
    await user.click(within(section).getByRole("button", { name: /Keep the list position/ }));
    expect(onOpenEntry).toHaveBeenCalledExactlyOnceWith(boardEntry(card));
  });

  it("gives a pinned checkout thread one age in Recent work and in Pinned threads, the sidebar row's", async () => {
    const base = homeSources();
    const threeDaysAgo = new Date(NOW - 3 * 24 * 60 * 60_000 - 60_000).toISOString();
    // The board's time moved when the host last looked at the thread's checkout;
    // the thread itself last moved three days ago, which is what its row says.
    const card = asking(new Date(NOW - 20_000).toISOString());
    const projectNames = new Map([[String(card.projectId), "Octant"]]);
    const pinned = {
      threadId: ONE_ID,
      title: "Keep the list position",
      projectId: String(card.projectId),
      pinned: true,
      updatedAt: threeDaysAgo,
    };
    render(
      <HomeSectionsView
        counts={{ needYou: 0, working: 0, finished: 0 }}
        generation={0}
        onRefresh={vi.fn()}
        sections={[
          { id: "recent-work", column: "main" },
          { id: "pinned-threads", column: "main" },
        ]}
        sources={{
          ...base,
          ...board([card]),
          recentWork: {
            ...base.recentWork,
            threads: [{ mode: "code", thread: { ...pinned, activity: "idle" } }],
            projectNames,
          },
          pinnedThreads: {
            threads: [{ ...pinned, lifecycle: "active", branch: "main" }],
            projectNames,
            onOpenThread: vi.fn(),
          },
        }}
      />,
    );

    const recent = await findSection("Recent work");
    const pinnedSection = await findSection("Pinned threads");
    for (const section of [recent, pinnedSection]) {
      expect(section.querySelector(".home-section__row-where")?.textContent).toBe("Octant · main");
      expect(section.querySelector(".home-section__row-when")?.textContent).toBe("3d");
    }
  });

  it("words a thread's age as its sidebar row does, in weeks past six days", async () => {
    const base = homeSources();
    renderSection("pinned-threads", {
      ...base,
      pinnedThreads: {
        ...base.pinnedThreads,
        threads: [
          {
            mode: "chat",
            threadId: "chat-1",
            title: "Plan the offsite",
            pinned: true,
            lifecycle: "active",
            updatedAt: new Date(NOW - 10 * 24 * 60 * 60_000).toISOString(),
          },
        ],
      },
    });
    const section = await findSection("Pinned threads");

    expect(section.querySelector(".home-section__row-meta")?.textContent).toBe("1w");
  });

  it("says in Customize that no threads are pinned", async () => {
    renderSection("pinned-threads", homeSources(), { arranged: true });
    const section = await findSection("Pinned threads");

    expect(within(section).getByText("No pinned threads.")).toBeVisible();
    expect(section.dataset.state).toBe("empty");
  });
});

describe("Handovers on Home", () => {
  it("shows the checkpoint time and opens the paused folder thread only after confirmation", async () => {
    const open = vi.fn();
    const item = {
      moveId: "checkpoint",
      title: "Draft an agenda",
      mode: "work" as const,
      from: "Laptop",
      takenAt: decodeUtcTimestamp("2026-12-15T08:09:00.000Z"),
    };
    const send = vi.fn(async (command: { kind: string }) =>
      command.kind === "list-checkpoints"
        ? { status: "checkpoints" as const, items: [item] }
        : command.kind === "continue-checkpoint"
          ? {
              status: "checkpoint-started" as const,
              mode: "work" as const,
              threadId: "paused",
              projectId: "destination",
            }
          : undefined,
    );
    renderSection("handovers", {
      ...homeSources(),
      handovers: async () => [],
      gitHandovers: { send, open },
    });
    const section = await findSection("Handovers");
    const button = await within(section).findByRole("button", {
      name: /Continue from checkpoint \(\d{1,2}:09( [AP]M)?\)/,
    });
    expect(within(section).getByText(item.title)).toBeVisible();
    expect(section).toHaveTextContent(absoluteDay(item.takenAt));
    expect(open).not.toHaveBeenCalled();
    await userEvent.click(button);
    await waitFor(() =>
      expect(open).toHaveBeenCalledExactlyOnceWith("paused", {
        mode: "work",
        projectId: "destination",
        title: item.title,
      }),
    );
    expect(send.mock.calls.at(-1)?.[0]).toEqual({
      kind: "continue-checkpoint",
      moveId: item.moveId,
    });
    // Home drops a section with nothing left in it.
    await waitFor(() => expect(section).not.toBeInTheDocument());
  });
  it("opens a paused handover once in the chosen matching Project", async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    const item = {
      handoverId: "a",
      from: "Laptop",
      repository: "https://example.invalid/owner/project.git",
      branch: "octant/handover/release",
      projects: [
        { name: "App", projectId: "11111111", bindingRevisionId: "one" },
        { name: "App", projectId: "22222222", bindingRevisionId: "two" },
      ],
    };
    const send = vi.fn(async (command: { kind: string }) =>
      command.kind === "list-handovers"
        ? { status: "handovers" as const, items: [item] }
        : { status: "handover-started" as const, threadId: "paused" },
    );
    renderSection("handovers", {
      ...homeSources(),
      handovers: async () => [],
      gitHandovers: { send, open },
    });
    const section = await findSection("Handovers");
    await user.click(await within(section).findByRole("button", { name: /Continue Git handover/ }));
    expect(within(screen.getByRole("dialog")).getByText(/Laptop.*octant\/handover/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Fetch and continue" })).toBeDisabled();
    await user.click(screen.getByRole("combobox", { name: "Matching Project" }));
    await user.click(await screen.findByRole("option", { name: /App.*22222222/ }));
    expect(send).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "Fetch and continue" }));
    await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith("paused"));
    expect(send.mock.calls.at(-1)?.[0]).toEqual({
      kind: "continue-handover",
      handoverId: "a",
      projectChoice: { projectId: "22222222", bindingRevisionId: "two" },
    });
    // Home drops a section with nothing left in it.
    await waitFor(() => expect(section).not.toBeInTheDocument());
  });
  it("opens the exact local thread from a received move and drops it after access ends", async () => {
    const user = userEvent.setup();
    const base = homeSources();
    const opened = vi.fn();
    const entry = thread(5);
    const handovers = vi.fn(async () => [
      { mode: "code" as const, threadId: entry.thread.threadId, from: "Laptop" },
      { mode: "chat" as const, threadId: "thread-4", from: "Other mode" },
      { mode: "code" as const, threadId: "thread-3", from: "No longer listed" },
    ]);
    const sources = {
      ...base,
      handovers,
      recentWork: {
        ...base.recentWork,
        threads: [thread(4), entry, { ...entry, mode: "work" as const }],
        onOpenThread: opened,
      },
    };
    const { rerenderSection } = renderSection("handovers", sources);
    const section = await findSection("Handovers");
    const row = await within(section).findByRole("button", { name: /Task 5/ });
    expect(row).toHaveTextContent("Laptop");
    expect(within(section).queryByText("Task 4")).toBeNull();
    await user.click(row);
    expect(opened).toHaveBeenCalledExactlyOnceWith(entry);
    handovers.mockResolvedValue([]);
    rerenderSection(sources, 1);
    // Home drops a section with nothing left in it.
    await waitFor(() => expect(section).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /Task 5/ })).toBeNull();
  });

  it("keeps the handover read unavailable outside a desktop window", async () => {
    renderSection("handovers", homeSources(), { arranged: true });
    expect(
      await within(await findSection("Handovers")).findByText(
        "Handovers continue in the desktop app.",
      ),
    ).toBeVisible();
  });
});
