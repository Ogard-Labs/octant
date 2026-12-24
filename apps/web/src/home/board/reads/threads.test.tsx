import { decodeUtcTimestamp } from "@octant/contracts";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { AgentRunCenterSummary, CodeBoardCard } from "@octant/contracts";
import type { HomeBoardPlacements } from "@octant/contracts/shell";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ChatThreadNavigationItem } from "../../../shell/navigationModel";
import { HomeBoard } from "../HomeBoard";
import { boardSources, findWidget, NOW, renderWidget } from "../HomeBoard.test-fixtures";
import type { HomeBoardSources } from "./sources";

function thread(index: number, overrides: Partial<ChatThreadNavigationItem> = {}) {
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

function working(overrides: Partial<HomeBoardSources["workingNow"]> = {}): HomeBoardSources {
  const sources = boardSources();
  return { ...sources, workingNow: { ...sources.workingNow, ...overrides } };
}

function client(items: ReadonlyArray<unknown>): AgentRunClient {
  return {
    center: vi.fn(async () => ({ items })),
  } as unknown as AgentRunClient;
}

describe("Recent work on Home", () => {
  it("merges older conversations with board cards and opens the original kinds even with identical ids", async () => {
    const user = userEvent.setup();
    const openCard = vi.fn();
    const openThread = vi.fn();
    const base = boardSources();
    const chat = {
      mode: "chat" as const,
      thread: thread(1, { title: "Trip", activity: "idle" }).thread,
    };
    const work = {
      mode: "work" as const,
      thread: thread(3, { title: "Brief", activity: "idle", threadId: "thread-1" }).thread,
    };
    const code = {
      threadId: "thread-1",
      projectId: "project-2",
      title: "Build",
      status: "ready",
      executing: false,
      lastMeaningfulActivityAt: new Date(NOW - 2 * 60_000).toISOString(),
      changedFiles: { kind: "unavailable" },
      worktree: { kind: "unavailable" },
    } as unknown as CodeBoardCard;

    renderWidget("recent-work", "wide", {
      ...base,
      recentWork: {
        ...base.recentWork,
        threads: [work, thread(1, { title: "Build", activity: "idle" }), chat],
        continueCards: { kind: "ready", cards: [code], running: [], runningTotal: 0 },
        onOpenCard: openCard,
        onOpenThread: openThread,
      },
    });
    const tile = await findWidget("Recent work");
    expect([...tile.querySelectorAll(".home-tile__row-title")].map((el) => el.textContent)).toEqual(
      ["Trip", "Build", "Brief"],
    );
    await user.click(within(tile).getByRole("button", { name: /Trip/ }));
    await user.click(within(tile).getByRole("button", { name: /Build/ }));
    await user.click(within(tile).getByRole("button", { name: /Brief/ }));
    expect(openThread).toHaveBeenNthCalledWith(1, chat);
    expect(openThread).toHaveBeenNthCalledWith(2, work);
    expect(openCard).toHaveBeenCalledExactlyOnceWith(code);
  });
});

describe("Working now on Home", () => {
  it("keeps its box while nothing is running and says so in one sentence", async () => {
    renderWidget("working-now", "small", working({ threads: [thread(1, { activity: "idle" })] }));
    const tile = await findWidget("Working now");

    expect(within(tile).getByText("Nothing is working right now.")).toBeVisible();
    expect(within(tile).queryByText("Task 1")).toBeNull();
  });

  it("lists a running thread with its current step and when it last moved", async () => {
    renderWidget(
      "working-now",
      "wide",
      working({
        threads: [thread(4, { providerInstanceId: "p1", projectId: "project-1" })],
        providers: new Map([["p1", { displayName: "Codex", driverKind: "codex" }]]),
        projectNames: new Map([["project-1", "octant"]]),
        boardFacts: new Map([["thread-4", { step: "Running the web tests" }]]),
      }),
    );
    const tile = await findWidget("Working now");

    expect(within(tile).getByRole("button", { name: /Task 4/ })).toHaveTextContent(
      "octant · Running the web tests · Active 4m",
    );
  });

  it("shows the running command and how long the turn has really run", async () => {
    renderWidget(
      "working-now",
      "wide",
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
    expect(row).toHaveTextContent("Command: bun run test · Running 7m");
    expect(row).not.toHaveTextContent("Active");
  });

  it("says a turn that is waiting on the person in plain words, not code", async () => {
    renderWidget(
      "working-now",
      "wide",
      working({
        threads: [
          thread(1, {
            turnStartedAt: new Date(NOW - 60_000).toISOString(),
            liveStep: { kind: "waiting", reason: "approval" },
          }),
        ],
      }),
    );

    expect(await screen.findByRole("button", { name: /Task 1/ })).toHaveTextContent(
      "Waiting for approval",
    );
  });

  it("falls back to the Project name when the host reports no step, and names a remote host", async () => {
    renderWidget(
      "working-now",
      "wide",
      working({
        threads: [thread(1, { projectId: "project-1" })],
        projectNames: new Map([["project-1", "octant"]]),
        host: "Studio Mac",
      }),
    );

    expect(await screen.findByRole("button", { name: /Task 1/ })).toHaveTextContent(
      "octant · Studio Mac",
    );
  });

  it("opens the thread that was clicked", async () => {
    const user = userEvent.setup();
    const onOpenRow = vi.fn();
    renderWidget("working-now", "wide", working({ onOpenRow, threads: [thread(1), thread(2)] }));

    await user.click(await screen.findByRole("button", { name: /Task 2/ }));

    expect(onOpenRow).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ mode: "code", threadId: "thread-2" }),
    );
  });

  it("draws as many rows as its slots, counts them all, and opens Running from See all", async () => {
    const user = userEvent.setup();
    const onOpenRunning = vi.fn();
    renderWidget(
      "working-now",
      "wide",
      working({ onOpenRunning, threads: [1, 2, 3, 4, 5, 6, 7].map((index) => thread(index)) }),
    );
    const tile = await findWidget("Working now");

    expect(within(tile).getAllByRole("button", { name: /Task \d/ })).toHaveLength(3);
    expect(within(tile).getByText("3 of 7")).toBeVisible();
    expect(within(tile).getByText("Task 1")).toBeVisible();
    expect(within(tile).queryByText("Task 4")).toBeNull();

    await user.click(within(tile).getByRole("button", { name: "See all of Working now" }));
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
    renderWidget("working-now", "wide", working({ agentRunClient: reader, threads: [thread(1)] }));

    const row = await screen.findByRole("button", { name: /Resting thread/ });
    expect(row).toHaveTextContent("reviewer: Review the diff · Running 12m");
    expect(reader.center).toHaveBeenCalledWith({ status: "active", mode: "all", limit: 50 });
  });

  it("keeps listing threads when the agent run read is refused", async () => {
    const reader = {
      center: vi.fn(async () => {
        throw new Error("refused");
      }),
    } as unknown as AgentRunClient;
    renderWidget("working-now", "wide", working({ agentRunClient: reader, threads: [thread(1)] }));

    expect(await screen.findByRole("button", { name: /Task 1/ })).toBeVisible();
    await waitFor(() => expect(reader.center).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: /Task 1/ })).toBeVisible();
  });

  it("reads the agent runs again when the thread lists change, and not on its own", async () => {
    const reader = client([]);
    const { rerenderWidget } = renderWidget(
      "working-now",
      "wide",
      working({ agentRunClient: reader, runRevision: 0 }),
    );
    await waitFor(() => expect(reader.center).toHaveBeenCalledTimes(1));

    rerenderWidget(working({ agentRunClient: reader, runRevision: 0 }));
    expect(reader.center).toHaveBeenCalledTimes(1);

    rerenderWidget(working({ agentRunClient: reader, runRevision: 1 }));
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
    const placements: HomeBoardPlacements = [
      { id: "working-now", size: "wide" },
      { id: "computers", size: "wide" },
    ];
    const board = (revision: number) => {
      const sources = working({
        agentRunClient: reader,
        runRevision: revision,
        threads: [thread(1)],
      });
      return (
        <HomeBoard
          counts={{ needYou: 0, working: 0 }}
          generation={0}
          placements={placements}
          pullRequestsPart={false}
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
    const { rerender } = render(board(0));
    await findWidget("Working now");
    await findWidget("Computers");
    expect(reader.center).toHaveBeenCalledTimes(1);

    // A streaming Chat reply moves the navigation topics on every delta.
    for (let revision = 1; revision <= 10; revision += 1) rerender(board(revision));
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
    const onOpenList = vi.fn();
    const sources = boardSources({
      mode: "chat",
      workingNow: { ...boardSources().workingNow, modes: ["chat", "work"], threads: [] },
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
            // A Chat thread filed under no Project names none.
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
        onOpenList,
      },
    });

    // Large holds all four; Wide shows the newest three.
    renderWidget("pinned-threads", "large", sources);
    const tile = await findWidget("Pinned threads");

    const titles = [...tile.querySelectorAll(".home-tile__row-title")].map(
      (element) => element.textContent,
    );
    expect(titles).toEqual([
      "Review release checklist",
      "Ship Home widgets",
      "Weekly brief",
      "Naming ideas",
    ]);
    expect(within(tile).getByText("Docs · 8m")).toBeVisible();
    expect(within(tile).getByText("Docs · release/1.2 · 2m")).toBeVisible();
    expect(within(tile).getByText("Octant · feature/home-widgets · 5m")).toBeVisible();
    // The same glyph and tone the sidebar row gives the state, under a name
    // said in full, since the row shows no word of its own.
    const asks = within(tile).getByRole("img", { name: "Waiting for approval" });
    expect(asks).toBeVisible();
    expect(asks).toHaveAttribute("data-tone", "held");
    expect(asks).toHaveAttribute("data-glyph", "shield");
    const working = within(tile).getByRole("img", { name: "Working" });
    expect(working).toBeVisible();
    expect(working).toHaveAttribute("data-tone", "progress");
    expect(working).toHaveAttribute("data-glyph", "spinner");
    expect(within(tile).getByRole("img", { name: "Settled" })).toBeVisible();
    expect(within(tile).queryByText("Unpinned thread")).toBeNull();
    expect(within(tile).queryByText("Archived pinned thread")).toBeNull();
    expect(within(tile).queryByText("Project conversation")).toBeNull();

    await user.click(within(tile).getByRole("button", { name: /Ship Home widgets/ }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith("code-1", "code");
    // Matching IDs in three modes must still open their own rows.
    await user.click(within(tile).getByRole("button", { name: /Weekly brief/ }));
    await user.click(within(tile).getByRole("button", { name: /Naming ideas/ }));
    expect(onOpenThread).toHaveBeenNthCalledWith(2, "code-1", "work");
    expect(onOpenThread).toHaveBeenNthCalledWith(3, "code-1", "chat");

    await user.click(within(tile).getByRole("button", { name: "See all of Pinned threads" }));
    expect(onOpenList).toHaveBeenCalledTimes(1);
  });

  it("draws a pinned Code thread the board has read as Recent work draws it, with its state at the row's end", async () => {
    const user = userEvent.setup();
    const onOpenCard = vi.fn();
    const base = boardSources();
    const boardCard = {
      threadId: "code-1",
      projectId: "proj-1",
      title: "Keep the list position",
      status: "waiting",
      executing: false,
      lastMeaningfulActivityAt: new Date(NOW - 10 * 60_000).toISOString(),
      changedFiles: { kind: "unavailable" },
      worktree: { kind: "available", head: { kind: "branch", name: "main" } },
    } as unknown as CodeBoardCard;
    const sources: HomeBoardSources = {
      ...base,
      recentWork: {
        ...base.recentWork,
        continueCards: { kind: "ready", cards: [boardCard], running: [], runningTotal: 0 },
        onOpenCard,
      },
      pinnedThreads: {
        threads: [
          {
            threadId: "code-1",
            title: "Keep the list position",
            projectId: "proj-1",
            pinned: true,
            lifecycle: "active",
            branch: "main",
            updatedAt: new Date(NOW - 60_000).toISOString(),
          },
        ],
        projectNames: new Map([["proj-1", "Octant"]]),
        onOpenThread: vi.fn(),
        onOpenList: vi.fn(),
      },
    };

    renderWidget("pinned-threads", "small", sources);
    const tile = await findWidget("Pinned threads");

    expect(within(tile).getByText("Waiting")).toBeVisible();
    // The age is the thread's own last change, as the sidebar reads it, and
    // stands apart so the chip beside it cuts the branch before the age.
    const meta = tile.querySelector(".home-tile__row-meta");
    expect(meta?.textContent).toBe("Octant · main · 1m");
    expect(meta?.querySelector(".home-tile__row-meta-age")?.textContent).toBe(" · 1m");
    await user.click(within(tile).getByRole("button", { name: /Keep the list position/ }));
    expect(onOpenCard).toHaveBeenCalledExactlyOnceWith(boardCard);
  });

  it("gives a pinned Code thread one age in Recent work and in Pinned threads, the sidebar row's", async () => {
    const base = boardSources();
    const threeDaysAgo = new Date(NOW - 3 * 24 * 60 * 60_000 - 60_000).toISOString();
    // The board's time moved when the host last looked at the thread's checkout;
    // the thread itself last moved three days ago, which is what its row says.
    const boardCard = {
      threadId: "code-1",
      projectId: "proj-1",
      title: "Keep the list position",
      status: "waiting",
      executing: false,
      lastMeaningfulActivityAt: new Date(NOW - 20_000).toISOString(),
      changedFiles: { kind: "unavailable" },
      worktree: { kind: "available", head: { kind: "branch", name: "main" } },
    } as unknown as CodeBoardCard;
    const sources: HomeBoardSources = {
      ...base,
      recentWork: {
        ...base.recentWork,
        continueCards: { kind: "ready", cards: [boardCard], running: [], runningTotal: 0 },
        threads: [
          {
            mode: "code",
            thread: {
              threadId: "code-1",
              title: "Keep the list position",
              activity: "idle",
              pinned: true,
              updatedAt: threeDaysAgo,
            },
          },
        ],
        projectNames: new Map([["proj-1", "Octant"]]),
      },
      pinnedThreads: {
        threads: [
          {
            threadId: "code-1",
            title: "Keep the list position",
            projectId: "proj-1",
            pinned: true,
            lifecycle: "active",
            branch: "main",
            updatedAt: threeDaysAgo,
          },
        ],
        projectNames: new Map([["proj-1", "Octant"]]),
        onOpenThread: vi.fn(),
        onOpenList: vi.fn(),
      },
    };
    render(
      <HomeBoard
        counts={{ needYou: 0, working: 0 }}
        generation={0}
        placements={[
          { id: "recent-work", size: "small" },
          { id: "pinned-threads", size: "small" },
        ]}
        pullRequestsPart={false}
        sources={sources}
      />,
    );

    const recent = await findWidget("Recent work");
    const pinned = await findWidget("Pinned threads");
    expect(recent.querySelector(".home-tile__row-meta")?.textContent).toBe("Octant · main · 3d");
    expect(pinned.querySelector(".home-tile__row-meta")?.textContent).toBe("Octant · main · 3d");
  });

  it("words a thread's age as its sidebar row does, in weeks past six days", async () => {
    const base = boardSources();
    renderWidget("pinned-threads", "small", {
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
    const tile = await findWidget("Pinned threads");

    expect(tile.querySelector(".home-tile__row-meta")?.textContent).toBe("1w");
  });

  it("never infers a finished reply from an old waiting status", async () => {
    const base = boardSources();
    const card = (threadId: string, statusReason: string) =>
      ({
        threadId,
        projectId: "proj-1",
        title: `Thread ${threadId}`,
        status: "waiting",
        statusReason,
        executing: false,
        lastMeaningfulActivityAt: new Date(NOW - 10 * 60_000).toISOString(),
        changedFiles: { kind: "unavailable" },
        worktree: { kind: "available", head: { kind: "branch", name: "main" } },
      }) as unknown as CodeBoardCard;
    const sources: HomeBoardSources = {
      ...base,
      recentWork: {
        ...base.recentWork,
        continueCards: {
          kind: "ready",
          cards: [card("finished", "delivery-waiting"), card("asks", "awaiting-input")],
          running: [],
          runningTotal: 0,
        },
      },
    };

    renderWidget("recent-work", "small", sources);
    const tile = await findWidget("Recent work");

    const row = (title: string): HTMLElement => {
      const slot = within(tile).getByText(title).closest(".home-tile__slot");
      if (!(slot instanceof HTMLElement)) throw new Error(`No row for ${title}`);
      return slot;
    };
    expect(within(row("Thread finished")).getByText("Waiting")).toBeVisible();
    expect(within(row("Thread finished")).queryByText("Finished")).toBeNull();
    expect(within(row("Thread asks")).getByText("Waiting")).toBeVisible();
  });

  it("keeps its fixed box and says so when no threads are pinned", async () => {
    renderWidget("pinned-threads", "small", boardSources());
    const tile = await findWidget("Pinned threads");

    expect(within(tile).getByText("No pinned threads.")).toBeVisible();
    expect(tile.dataset.state).toBe("empty");
    expect(tile.querySelectorAll(".home-tile__slot")).toHaveLength(3);
  });
});

describe("Handovers on Home", () => {
  it("shows the checkpoint time and opens the paused Work thread only after confirmation", async () => {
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
    renderWidget("handovers", "wide", {
      ...boardSources(),
      handovers: async () => [],
      gitHandovers: { send, open },
    });
    const tile = await findWidget("Handovers");
    const button = await within(tile).findByRole("button", {
      name: /Continue from checkpoint \(\d\d:09\)/,
    });
    expect(within(tile).getByText(item.title)).toBeVisible();
    expect(tile).toHaveTextContent(new Date(item.takenAt).toLocaleDateString());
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
    expect(await within(tile).findByText("No handovers waiting.")).toBeVisible();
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
    renderWidget("handovers", "wide", {
      ...boardSources(),
      handovers: async () => [],
      gitHandovers: { send, open },
    });
    const tile = await findWidget("Handovers");
    await user.click(await within(tile).findByRole("button", { name: /Continue Git handover/ }));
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
    expect(await within(tile).findByText("No handovers waiting.")).toBeVisible();
  });
  it("opens the exact local thread from a received move and drops it after access ends", async () => {
    const user = userEvent.setup();
    const base = boardSources();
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
    const { rerenderWidget } = renderWidget("handovers", "wide", sources);
    const tile = await findWidget("Handovers");
    const row = await within(tile).findByRole("button", { name: /Task 5/ });
    expect(row).toHaveTextContent("Laptop");
    expect(within(tile).queryByText("Task 4")).toBeNull();
    await user.click(row);
    expect(opened).toHaveBeenCalledExactlyOnceWith(entry);
    handovers.mockResolvedValue([]);
    rerenderWidget(sources, 1);
    expect(await within(tile).findByText("No handovers waiting.")).toBeVisible();
    expect(within(tile).queryByRole("button", { name: /Task 5/ })).toBeNull();
  });

  it("keeps the handover read unavailable outside a desktop window", async () => {
    renderWidget("handovers", "wide", boardSources());
    expect(
      await within(await findWidget("Handovers")).findByText(
        "Handovers continue in the desktop app.",
      ),
    ).toBeVisible();
  });
});
