import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { AgentRunCenterSummary } from "@octant/contracts";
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
    expect(within(tile).getByText("7")).toBeVisible();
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
