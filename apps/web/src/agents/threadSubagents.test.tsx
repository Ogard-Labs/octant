import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EnvironmentSubagents } from "../environment/EnvironmentSubagents";
import { observedChildFixture } from "./agentActivityFixtures";
import { TurnActivityRows } from "../transcript/TurnActivityRows";
import { ReplyDetailContext } from "../transcript/replyDetail";
import { ThreadSubagentsProvider, TurnSubagentRows } from "./threadSubagents";

const threadId = "11111111-1111-4111-8111-111111111111";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function run(runId: string, overrides: Record<string, unknown>) {
  return {
    runId,
    requestId: `r-${runId}`,
    parentThreadId: threadId,
    role: "research",
    task: `Task ${runId}`,
    lifecycleStatus: "completed",
    executionKind: "octant-managed",
    usageQuality: "provider-reported",
    resultAcknowledgement: { required: false, acknowledged: false },
    version: 1,
    createdAt: "2026-11-17T10:00:00.000Z",
    updatedAt: "2026-11-17T10:05:21.000Z",
    ...overrides,
  };
}

function client(entries: ReadonlyArray<unknown>, observations: ReadonlyArray<unknown> = []) {
  const parentSummary = vi.fn(async () => ({ parentThreadId: threadId, entries, observations }));
  return {
    client: { parentSummary, acknowledge: vi.fn(), cancel: vi.fn() } as unknown as AgentRunClient,
    parentSummary,
  };
}

describe("TurnSubagentRows", () => {
  it("lists under a turn the subagents it started, with what ran them, how long, and how they ended", async () => {
    const { client: agents } = client(
      [
        run("90000000-0000-4000-8000-000000000001", {
          task: "Judge batch one\nRead every file",
          route: {
            executionProviderInstanceId: "55555555-5555-4555-8555-555555555555",
            executionModelId: "sonnet-5-5",
          },
          normalizedReasoning: "high",
          result: { reference: "r", text: "\nJudged 1 of 1; skipped none", truncated: false },
        }),
        // Started after the next turn began, so it is that turn's.
        run("90000000-0000-4000-8000-000000000002", {
          task: "Later batch",
          createdAt: "2026-11-17T10:30:00.000Z",
        }),
      ],
      [observedChildFixture({ firstObservedAt: "2026-11-17T10:01:00.000Z" as never })],
    );
    render(
      <ThreadSubagentsProvider client={agents} onOpenSubagent={vi.fn()} threadId={threadId}>
        <TurnSubagentRows
          window={{ from: "2026-11-17T09:59:00.000Z", until: "2026-11-17T10:20:00.000Z" }}
        />
      </ThreadSubagentsProvider>,
    );
    const list = await screen.findByRole("list", { name: "Agents" });
    const rows = within(list).getAllByRole("button");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAccessibleName(
      "Judge batch one, 55555555-5555-4555-8555-555555555555 Sonnet 5.5 High, Finished, 5m 21s",
    );
    expect(rows[0]).toHaveTextContent("Judged 1 of 1; skipped none");
    // A provider's own subagent reports its progress; with no model reported it shows none.
    expect(rows[1]).toHaveTextContent("Inspect parser");
    expect(rows[1]).toHaveTextContent("Reading the parser");
    expect(rows[1]).toHaveAccessibleName(
      /^Inspect parser, 55555555-5555-4555-8555-555555555555, Working/,
    );
    expect(screen.queryByText("Later batch")).toBeNull();
  });

  it("says which step a working run is on, and why a stopped one stopped", async () => {
    const step = { toolName: "Bash", summary: "bun run test" };
    const { client: agents } = client([
      run("90000000-0000-4000-8000-000000000001", { lifecycleStatus: "running", latestStep: step }),
      run("90000000-0000-4000-8000-000000000002", {
        lifecycleStatus: "running",
        latestStep: { toolName: "mcp__linear__list_issues" },
      }),
      run("90000000-0000-4000-8000-000000000003", { lifecycleStatus: "running" }),
      // One that waits says so: its last step is not what holds it.
      run("90000000-0000-4000-8000-000000000004", { lifecycleStatus: "waiting", latestStep: step }),
      run("90000000-0000-4000-8000-000000000005", {
        lifecycleStatus: "failed",
        recoveryReason: "The model refused the request.\nDetails follow.",
      }),
      run("90000000-0000-4000-8000-000000000006", {
        lifecycleStatus: "interrupted",
        recoveryReason: "restart-without-resumable-execution",
      }),
      run("90000000-0000-4000-8000-000000000007", { lifecycleStatus: "failed" }),
    ]);
    render(
      <ThreadSubagentsProvider client={agents} onOpenSubagent={vi.fn()} threadId={threadId}>
        <TurnSubagentRows window={{ from: "2026-11-17T09:59:00.000Z" }} />
      </ThreadSubagentsProvider>,
    );
    const list = await screen.findByRole("list", { name: "Agents" });
    expect(
      [...list.querySelectorAll(".turn-subagents__latest")].map((line) => line.textContent),
    ).toEqual([
      "Bash · bun run test",
      "list issues (linear)",
      "Working",
      "Waiting",
      "The model refused the request.",
      "Stopped when Octant restarted. Retry to run it again.",
      "Failed",
    ]);
    // The name stays the task and its state, so a step never renames the button.
    expect(within(list).getAllByRole("button")[0]).toHaveAccessibleName(/Working/);
    expect(within(list).getAllByRole("button")[0]).not.toHaveAccessibleName(/bun run test/);
  });

  it("at Answers only keeps failed and waiting subagents and counts the rest as hidden", async () => {
    const { client: agents } = client([
      run("90000000-0000-4000-8000-000000000001", { task: "Done batch" }),
      run("90000000-0000-4000-8000-000000000002", {
        task: "Broken batch",
        lifecycleStatus: "failed",
      }),
      run("90000000-0000-4000-8000-000000000003", {
        task: "Asking batch",
        lifecycleStatus: "waiting",
      }),
    ]);
    render(
      <ThreadSubagentsProvider client={agents} threadId={threadId}>
        <ReplyDetailContext.Provider value="answers">
          <TurnActivityRows
            activity={{ rows: [], reasoning: "" }}
            running={false}
            settled
            subagents={{ from: "2026-11-17T09:59:00.000Z" }}
          />
        </ReplyDetailContext.Provider>
      </ThreadSubagentsProvider>,
    );
    const list = await screen.findByRole("list", { name: "Agents" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual([expect.stringContaining("Broken batch"), expect.stringContaining("Asking batch")]);
    expect(screen.getByRole("button", { name: "1 step hidden" })).toBeVisible();
  });

  it("lists a turn's subagents when the turn left no tool row of its own", async () => {
    const { client: agents } = client([], [observedChildFixture()]);
    render(
      <ThreadSubagentsProvider client={agents} threadId={threadId}>
        <TurnActivityRows
          activity={{ rows: [], reasoning: "" }}
          running={false}
          subagents={{ from: "2026-09-26T09:00:00.000Z" }}
        />
      </ThreadSubagentsProvider>,
    );
    expect(await screen.findByRole("listitem")).toHaveTextContent("Inspect parser");
  });

  it("reads the thread's subagents once for Environment's Agents and the transcript's rows", async () => {
    const pane = client([
      run("90000000-0000-4000-8000-000000000001", { lifecycleStatus: "running" }),
    ]);
    const environmentOwn = client([]);
    render(
      <ThreadSubagentsProvider client={pane.client} threadId={threadId}>
        <TurnSubagentRows window={{ from: "2026-11-17T09:59:00.000Z" }} />
        <EnvironmentSubagents client={environmentOwn.client} threadId={threadId} />
      </ThreadSubagentsProvider>,
    );
    await screen.findByRole("list", { name: "Agents" });
    expect(await screen.findByRole("list", { name: "Working agents" })).toBeVisible();
    expect(pane.parentSummary).toHaveBeenCalled();
    expect(environmentOwn.parentSummary).not.toHaveBeenCalled();
  });

  it("opens the subagent's conversation when its row is clicked or Enter is pressed on it", async () => {
    const user = userEvent.setup();
    const onOpenSubagent = vi.fn();
    const { client: agents } = client(
      [run("90000000-0000-4000-8000-000000000001", { task: "Judge batch one" })],
      [observedChildFixture({ firstObservedAt: "2026-11-17T10:01:00.000Z" as never })],
    );
    render(
      <ThreadSubagentsProvider client={agents} onOpenSubagent={onOpenSubagent} threadId={threadId}>
        <TurnSubagentRows window={{ from: "2026-11-17T09:59:00.000Z" }} />
      </ThreadSubagentsProvider>,
    );
    const managed = await screen.findByRole("button", { name: /^Judge batch one, .*Finished/ });
    await user.click(managed);
    expect(onOpenSubagent).toHaveBeenLastCalledWith("90000000-0000-4000-8000-000000000001");

    const observed = screen.getByRole("button", { name: /^Inspect parser, .*Working/ });
    observed.focus();
    await user.keyboard("{Enter}");
    expect(onOpenSubagent).toHaveBeenLastCalledWith("observation:provider-child");
    await user.keyboard(" ");
    expect(onOpenSubagent).toHaveBeenCalledTimes(3);
  });

  it("ticks a working subagent's run time and stops a finished one's at its last update", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-11-17T10:00:30.000Z"), shouldAdvanceTime: true });
    const { client: agents } = client([
      run("90000000-0000-4000-8000-000000000001", {
        task: "Still going",
        lifecycleStatus: "running",
        updatedAt: "2026-11-17T10:00:20.000Z",
      }),
      run("90000000-0000-4000-8000-000000000002", { task: "Finished one" }),
    ]);
    render(
      <ThreadSubagentsProvider client={agents} onOpenSubagent={vi.fn()} threadId={threadId}>
        <TurnSubagentRows window={{ from: "2026-11-17T09:59:00.000Z" }} />
      </ThreadSubagentsProvider>,
    );
    const working = await screen.findByRole("button", { name: /^Still going, .*Working, 3\ds$/ });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    // The clock runs on, so the label is about five seconds later than it was.
    expect(working).toHaveAccessibleName(/Working, (3[5-9]|4\d)s$/);
    expect(
      screen.getByRole("button", { name: /^Finished one, .*Finished, 5m 21s$/ }),
    ).toBeVisible();
  });
});
