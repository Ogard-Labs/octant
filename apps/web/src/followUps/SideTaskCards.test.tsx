import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { SideTask } from "@octant/contracts";
import { ThreadSubagentOpenContext, ThreadSubagentsContext } from "../agents/threadSubagents";
import { listsOf } from "../threadReferences/threadReferenceLists.test-support";
import { ThreadReferencesContext } from "../threadReferences/ThreadReferences";
import { SideTaskInline, SideTaskProvider } from "./SideTaskCards";

const threadId = "00000000-0000-4000-8000-000000000020";
const sideTaskId = "00000000-0000-4000-8000-000000000061";
const turnId = "turn-1";
const runId = "00000000-0000-4000-8000-000000000071";

function task(overrides: Partial<SideTask> = {}): SideTask {
  return {
    status: "offered",
    offer: {
      id: sideTaskId,
      threadId,
      mode: "code",
      projectId: "00000000-0000-4000-8000-0000000000bb",
      suggestedBy: {
        providerInstanceId: "00000000-0000-4000-8000-000000000001",
        modelId: "sonnet",
      },
      title: "Fix stale install docs",
      reason: "The README still names the removed setup script.",
      prompt: "Update README.md so the install steps match scripts/setup.ts.",
      context: "fork",
      turnId,
      offeredAt: "2026-09-26T12:00:00.000Z",
    },
    ...overrides,
  } as never;
}

/** A thread a start created before side tasks ran as agents. */
const started = { threadId: "00000000-0000-4000-8000-000000000099" } as const;

const agentStarted = {
  kind: "side-task-agent-started",
  sideTaskId,
  threadId,
  runId,
  title: "Fix stale install docs",
  startedWith: "fresh",
} as const;

interface AgentsRead {
  readonly entries: ReadonlyArray<{
    readonly runId: string;
    readonly lifecycleStatus: string;
    readonly resultDeliveryOutcome?: string;
  }>;
  readonly onOpen?: (id?: string) => void;
}

function withAgents(agents: AgentsRead | undefined, children: ReactNode) {
  if (agents === undefined) return children;
  return (
    <ThreadSubagentsContext value={{ status: "ready", entries: agents.entries } as never}>
      <ThreadSubagentOpenContext value={agents.onOpen}>{children}</ThreadSubagentOpenContext>
    </ThreadSubagentsContext>
  );
}

function setup(
  tasks: () => ReadonlyArray<SideTask>,
  client: Record<string, unknown> = {},
  running = false,
  agents?: AgentsRead,
) {
  const full = {
    sideTasks: vi.fn(async () => ({ threadId, tasks: tasks() })),
    start: vi.fn(),
    continueHere: vi.fn(),
    dismiss: vi.fn(),
    setReporting: vi.fn(async () => ({
      kind: "side-task-reporting",
      sideTaskId,
      reporting: "stopped",
    })),
    ...client,
  };
  const onOpenThread = vi.fn();
  const tree = (read: AgentsRead | undefined) => (
    <SideTaskProvider client={full as never} onOpenThread={onOpenThread} threadId={threadId}>
      {withAgents(
        read,
        <SideTaskInline last loadedTurnIds={new Set([turnId])} running={running} turnId={turnId} />,
      )}
    </SideTaskProvider>
  );
  const view = render(tree(agents));
  return { client: full, onOpenThread, rerender: (read: AgentsRead) => view.rerender(tree(read)) };
}

describe("SideTaskInline", () => {
  it("asks whether an agent runs the offer or this thread does, and offers dismissing", async () => {
    setup(() => [task()]);

    expect(
      await screen.findByRole("article", { name: "Side task: Fix stale install docs" }),
    ).toBeVisible();
    expect(screen.getByText("The README still names the removed setup script.")).toBeVisible();
    expect(screen.getByText("Start an agent for this, or do it here?")).toBeVisible();
    expect(screen.getByRole("radiogroup", { name: "What the agent starts with" })).toBeVisible();
    expect(
      screen.getByText(
        "An agent works in its own worktree from the last commit and reports back here.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Start agent" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /New (worktree|thread|chat)/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Do it here" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Dismiss Fix stale install docs" })).toBeEnabled();
  });

  it("holds the fork choice back until the offering reply finishes", async () => {
    setup(() => [task()], {}, true);

    const include = await screen.findByRole("radio", { name: "Include this conversation" });
    expect(include).toBeDisabled();
    expect(screen.getByText("Available when this reply finishes.")).toBeVisible();
    expect(screen.getByRole("radio", { name: "Fresh" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Do it here" })).toBeEnabled();
  });

  it.each([
    ["chat", "An agent researches and reports back here. It cannot change anything."],
    ["work", "An agent works in this Project's folder and reports back here."],
    ["code", "An agent works in its own worktree from the last commit and reports back here."],
  ] as const)("says what an agent can do in %s", async (mode, line) => {
    setup(() => [task({ offer: { ...task().offer, mode } })]);
    expect(await screen.findByText(line)).toBeVisible();
  });

  it("starts an agent with the context the person picked, opening nothing and keeping focus", async () => {
    let status: SideTask["status"] = "offered";
    const onOpen = vi.fn();
    const { client, onOpenThread } = setup(
      () => [
        task(
          status === "started"
            ? { status, startedRunId: runId as never, startedWith: "fresh", agentStatus: "running" }
            : {},
        ),
      ],
      {
        start: vi.fn(async () => {
          status = "started";
          return agentStarted;
        }),
      },
      false,
      { entries: [], onOpen },
    );

    expect(await screen.findByRole("radio", { name: "Include this conversation" })).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: "Fresh" }));
    const start = screen.getByRole("button", { name: "Start agent" });
    await userEvent.click(start);
    expect(client.start).toHaveBeenCalledWith(threadId, sideTaskId, "fresh");
    expect(await screen.findByText(/Agent started/)).toBeVisible();
    expect(
      screen.getByRole("group", { name: "Side task: Fix stale install docs" }),
    ).toHaveTextContent("Fix stale install docsAgent started · WorkingOpen");
    expect(onOpen).not.toHaveBeenCalled();
    expect(onOpenThread).not.toHaveBeenCalled();
    expect(document.activeElement === document.body || document.activeElement === start).toBe(true);
  });

  it("asks the host's outside-content question and starts only when the person allows it", async () => {
    const question =
      "Let this thread start agents? It has read outside content (an agent's reply counts), which may be steering what it asks an agent to do. Approving covers the agents this thread starts later.";
    const start = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "side-task-refused",
        sideTaskId,
        reason: "outside-content",
        message: question,
      })
      .mockResolvedValueOnce(agentStarted);
    setup(() => [task()], { start });

    await userEvent.click(await screen.findByRole("button", { name: "Start agent" }));
    expect(await screen.findByText(question)).toBeVisible();
    expect(start).toHaveBeenNthCalledWith(1, threadId, sideTaskId, "fork");

    await userEvent.click(screen.getByRole("button", { name: "Allow and start agent" }));
    await waitFor(() =>
      expect(start).toHaveBeenNthCalledWith(2, threadId, sideTaskId, "fork", undefined, {
        allowOutsideContent: true,
      }),
    );
    await waitFor(() => expect(screen.queryByText(question)).toBeNull());
  });

  it.each([
    ["queued", "Queued"],
    ["starting", "Starting"],
    ["running", "Working"],
    ["waiting", "Waiting"],
    ["completed", "Finished"],
    ["failed", "Failed"],
    ["cancelled", "Cancelled"],
    ["interrupted", "Interrupted"],
  ] as const)("names a started agent that is %s in the interface's words", async (status, word) => {
    setup(() => [
      task({
        status: "started",
        startedRunId: runId as never,
        startedWith: "fresh",
        agentStatus: status,
      }),
    ]);
    expect(
      await screen.findByRole("group", { name: "Side task: Fix stale install docs" }),
    ).toHaveTextContent(`Fix stale install docsAgent started · ${word}`);
    expect(screen.queryByRole("button", { name: /reporting/ })).toBeNull();
  });

  it("follows the pane's live read of the agent over the host's read-time status", async () => {
    const onOpen = vi.fn();
    const sideTasks = vi.fn(async () => ({
      threadId,
      tasks: [
        task({
          status: "started",
          startedRunId: runId as never,
          startedWith: "fresh",
          agentStatus: "running",
        }),
      ],
    }));
    const { rerender } = setup(() => [], { sideTasks }, false, {
      entries: [{ runId, lifecycleStatus: "running" }],
      onOpen,
    });
    const receipt = await screen.findByRole("group", { name: "Side task: Fix stale install docs" });
    expect(receipt).toHaveTextContent("Working");
    const reads = sideTasks.mock.calls.length;

    rerender({ entries: [{ runId, lifecycleStatus: "completed" }], onOpen });
    expect(await screen.findByText(/Finished/)).toBeVisible();
    await waitFor(() => expect(sideTasks.mock.calls.length).toBeGreaterThan(reads));

    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(onOpen).toHaveBeenCalledWith(runId);
  });

  it.each(["failed", "invalidated"] as const)(
    "says when a started agent's result was not delivered here (%s)",
    async (delivery) => {
      setup(() => [
        task({
          status: "started",
          startedRunId: runId as never,
          startedWith: "fresh",
          agentStatus: "completed",
          agentResultDelivery: delivery,
        }),
      ]);
      expect(await screen.findByText(/Result not delivered here/)).toBeVisible();
    },
  );

  it("says nothing about delivery once the result reached the thread", async () => {
    setup(() => [
      task({
        status: "started",
        startedRunId: runId as never,
        startedWith: "fresh",
        agentStatus: "completed",
        agentResultDelivery: "delivered",
      }),
    ]);
    expect(await screen.findByText(/Agent started/)).toBeVisible();
    expect(screen.queryByText(/Result not delivered here/)).toBeNull();
  });

  it("shows the child thread's live state on the started receipt, and nothing when it is unknown", async () => {
    setup(() => [
      task({
        status: "started",
        startedWith: "fresh",
        startedThreadId: "00000000-0000-4000-8000-000000000099",
        childState: "attention",
      }),
    ]);

    expect(await screen.findByText(/Started in a new thread/)).toBeVisible();
    expect(screen.getByText(/Needs you/)).toBeVisible();
  });

  it("shows no state on the started receipt when the child cannot be read", async () => {
    setup(() => [
      task({
        status: "started",
        startedWith: "fresh",
        startedThreadId: "00000000-0000-4000-8000-000000000099",
      }),
    ]);

    expect(await screen.findByText(/Started in a new thread/)).toBeVisible();
    expect(screen.queryByText(/Needs you/)).toBeNull();
    expect(screen.queryByText(/Finished/)).toBeNull();
  });

  it("does the work in this thread and says it will run after the current reply when queued", async () => {
    let status: SideTask["status"] = "offered";
    const { client } = setup(() => [task({ status })], {
      continueHere: vi.fn(async () => {
        status = "continued-here";
        return {
          kind: "side-task-continued-here",
          sideTaskId,
          threadId,
          delivery: "queued",
        };
      }),
    });

    await userEvent.click(await screen.findByRole("button", { name: "Do it here" }));
    expect(client.continueHere).toHaveBeenCalledWith(threadId, sideTaskId);
    expect(await screen.findByText(/Queued here, runs after the current reply/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Do it here" })).toBeNull();
  });

  it.each([
    ["turn-running", "Wait for the reply to finish before including the conversation."],
    ["target-unavailable", "Agents are off in Settings. Turn them on to start this agent."],
  ] as const)(
    "shows why the host refused a start (%s) and keeps the offer open",
    async (reason, message) => {
      setup(() => [task()], {
        start: vi.fn(async () => ({ kind: "side-task-refused", sideTaskId, reason, message })),
      });

      await userEvent.click(await screen.findByRole("button", { name: "Start agent" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      expect(screen.getByRole("button", { name: "Start agent" })).toBeEnabled();
      expect(screen.queryByRole("button", { name: "Allow and start agent" })).toBeNull();
    },
  );

  it("shows an unconfirmed delivery after reopening without offering to send it again", async () => {
    const { client } = setup(() => [
      task({ status: "continued-here", continuedDelivery: "unconfirmed" }),
    ]);
    expect(await screen.findByText(/Not sure it was delivered/)).toBeVisible();
    expect(screen.getByText(/Check this thread and its queue/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Do it here" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Start agent" })).toBeNull();
    expect(client.continueHere).not.toHaveBeenCalled();
    expect(client.start).not.toHaveBeenCalled();
  });

  it.each(["offered", "continued-here"] as const)(
    "holds every action after a lost response until the host confirms the offer is %s",
    async (status) => {
      let responseLost = false;
      let readable = false;
      const sideTasks = vi.fn(async () => {
        if (responseLost && !readable) throw new Error("Host unavailable");
        return {
          threadId,
          tasks: [task(responseLost ? { status, continuedDelivery: "unconfirmed" } : {})],
        };
      });
      const { client } = setup(() => [], {
        sideTasks,
        continueHere: vi.fn(async () => {
          responseLost = true;
          throw new Error("Response lost after dispatch");
        }),
      });

      await userEvent.click(await screen.findByRole("button", { name: "Do it here" }));
      await waitFor(() => expect(sideTasks).toHaveBeenCalledTimes(2));
      expect(await screen.findByRole("alert")).toHaveTextContent("Waiting for this computer");
      expect(screen.getByRole("button", { name: "Do it here" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Start agent" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Dismiss Fix stale install docs" })).toBeDisabled();
      await userEvent.click(screen.getByRole("button", { name: "Do it here" }));
      expect(client.continueHere).toHaveBeenCalledTimes(1);

      readable = true;
      act(() => window.dispatchEvent(new Event("online")));
      if (status === "continued-here") {
        expect(await screen.findByText(/Not sure it was delivered/)).toBeVisible();
        expect(screen.queryByRole("button", { name: "Do it here" })).toBeNull();
      } else {
        await waitFor(() =>
          expect(screen.getByRole("button", { name: "Do it here" })).toBeEnabled(),
        );
      }
      expect(screen.queryByRole("alert")).toBeNull();
      expect(client.continueHere).toHaveBeenCalledTimes(1);
    },
  );

  it("holds stale choices when delivery was recorded but its following status read fails", async () => {
    let recorded = false;
    let readable = false;
    const sideTasks = vi.fn(async () => {
      if (recorded && !readable) throw new Error("Status read unavailable");
      return {
        threadId,
        tasks: [task(recorded ? { status: "continued-here", continuedDelivery: "queued" } : {})],
      };
    });
    const { client } = setup(() => [], {
      sideTasks,
      continueHere: vi.fn(async () => {
        recorded = true;
        return { kind: "side-task-continued-here", sideTaskId, threadId, delivery: "queued" };
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Do it here" }));
    await waitFor(() => expect(sideTasks).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "Do it here" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Start agent" })).toBeDisabled();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This computer recorded this action",
    );
    readable = true;
    act(() => window.dispatchEvent(new Event("online")));
    expect(await screen.findByText(/Queued here/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Do it here" })).toBeNull();
    expect(client.continueHere).toHaveBeenCalledTimes(1);
  });

  it("dismisses an offer without starting anything and leaves a receipt", async () => {
    let status: SideTask["status"] = "offered";
    const { client } = setup(() => [task({ status })], {
      dismiss: vi.fn(async () => {
        status = "dismissed";
        return { kind: "side-task-dismissed", sideTaskId };
      }),
    });

    await userEvent.click(
      await screen.findByRole("button", { name: "Dismiss Fix stale install docs" }),
    );
    await waitFor(() => expect(client.dismiss).toHaveBeenCalledWith(threadId, sideTaskId));
    expect(client.start).not.toHaveBeenCalled();
    expect(await screen.findByText("Dismissed")).toBeVisible();
  });

  it("opens a thread an earlier start created from its receipt", async () => {
    const { onOpenThread } = setup(() => [
      task({
        status: "started",
        startedThreadId: started.threadId,
        startedWith: "fresh",
      }),
    ]);

    expect(await screen.findByText(/Started in a new thread/)).toBeVisible();
    expect(screen.queryByText(/Agent started/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(onOpenThread).toHaveBeenCalledWith({
      mode: "code",
      threadId: started.threadId,
      title: "Fix stale install docs",
      projectId: "00000000-0000-4000-8000-0000000000bb",
    });
  });

  it("stops a started child's reports from its receipt and offers to resume them", async () => {
    let reporting: "on" | "stopped" | undefined = "on";
    const { client } = setup(
      () => [
        task({
          status: "started",
          startedThreadId: started.threadId,
          startedWith: "fresh",
          reporting,
        }),
      ],
      {
        setReporting: vi.fn(async (_thread: string, _id: string, on: boolean) => {
          reporting = on ? "on" : "stopped";
          return { kind: "side-task-reporting", sideTaskId, reporting };
        }),
      },
    );

    await userEvent.click(await screen.findByRole("button", { name: "Stop reporting" }));
    await waitFor(() =>
      expect(client.setReporting).toHaveBeenCalledWith(threadId, sideTaskId, false),
    );
    expect(await screen.findByRole("button", { name: "Resume reporting" })).toBeEnabled();

    await userEvent.click(screen.getByRole("button", { name: "Resume reporting" }));
    await waitFor(() =>
      expect(client.setReporting).toHaveBeenCalledWith(threadId, sideTaskId, true),
    );
    expect(await screen.findByRole("button", { name: "Stop reporting" })).toBeEnabled();
  });

  it("re-reads the offers when the pane's navigation moves while a started receipt is shown", async () => {
    const sideTasks = vi.fn(async () => ({
      threadId,
      tasks: [
        task({
          status: "started",
          startedWith: "fresh",
          startedThreadId: started.threadId,
        }),
      ],
    }));
    const client = { sideTasks, start: vi.fn(), continueHere: vi.fn(), dismiss: vi.fn() };
    const tree = (navigationRevision: number) => (
      <SideTaskProvider
        client={client as never}
        navigationRevision={navigationRevision}
        threadId={threadId}
      >
        <SideTaskInline last loadedTurnIds={new Set([turnId])} running={false} turnId={turnId} />
      </SideTaskProvider>
    );
    const view = render(tree(1));
    await waitFor(() => expect(sideTasks).toHaveBeenCalled());
    // The started task itself moves the provider onto the recovery cadence,
    // which reads once; the baseline is whatever that settles to.
    await act(async () => {});
    const before = sideTasks.mock.calls.length;

    view.rerender(tree(2));

    await waitFor(() => expect(sideTasks.mock.calls.length).toBeGreaterThan(before));
  });

  it("ignores navigation moves while no started receipt needs them", async () => {
    const sideTasks = vi.fn(async () => ({ threadId, tasks: [task()] }));
    const client = { sideTasks, start: vi.fn(), continueHere: vi.fn(), dismiss: vi.fn() };
    const tree = (navigationRevision: number) => (
      <SideTaskProvider
        client={client as never}
        navigationRevision={navigationRevision}
        threadId={threadId}
      >
        <SideTaskInline last loadedTurnIds={new Set([turnId])} running={false} turnId={turnId} />
      </SideTaskProvider>
    );
    const view = render(tree(1));
    await waitFor(() => expect(sideTasks).toHaveBeenCalledTimes(1));

    view.rerender(tree(2));
    await act(async () => {});

    expect(sideTasks).toHaveBeenCalledTimes(1);
  });

  function renderReceipt(listed = true) {
    const onOpen = vi.fn();
    const full = {
      sideTasks: vi.fn(async () => ({
        threadId,
        tasks: [
          task({
            status: "started",
            startedThreadId: started.threadId as never,
            startedWith: "fresh",
          }),
        ],
      })),
    };
    const row = {
      threadId: started.threadId,
      title: "Fix stale install docs",
      projectId: "project-1",
      checkoutChip: { checkoutKind: "managed-worktree" as const, label: "fix/install-docs" },
    };
    render(
      <ThreadReferencesContext.Provider value={listsOf({ code: listed ? [row] : [] }, onOpen)}>
        <textarea aria-label="Prompt" />
        <SideTaskProvider client={full as never} onOpenThread={vi.fn()} threadId={threadId}>
          <SideTaskInline last loadedTurnIds={new Set([turnId])} running={false} turnId={turnId} />
        </SideTaskProvider>
      </ThreadReferencesContext.Provider>,
    );
    return onOpen;
  }

  it("shows the started thread's card from its name on the receipt", async () => {
    const onOpen = renderReceipt();

    await userEvent.click(
      await screen.findByRole("button", { name: /^Thread: Fix stale install docs/ }),
    );

    const card = await screen.findByRole("dialog", { name: "Thread details" });
    expect(card).toHaveTextContent("fix/install-docs");
    expect(screen.getByRole("button", { name: "Open", hidden: true })).toBeInTheDocument();

    await userEvent.click(within(card).getByRole("button", { name: "Open thread" }));
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: started.threadId, mode: "code" }),
    );
  });

  it("shows the receipt's card on hover without taking focus from the prompt", async () => {
    const user = userEvent.setup();
    renderReceipt();
    const prompt = screen.getByRole("textbox", { name: "Prompt" });
    await user.click(prompt);

    await user.hover(await screen.findByRole("button", { name: /^Thread:/ }));

    expect(await screen.findByRole("dialog", { name: "Thread details" })).toBeVisible();
    expect(prompt).toHaveFocus();
  });

  it("keeps the receipt's title as text for a thread the window does not list", async () => {
    renderReceipt(false);

    expect(await screen.findByText(/Started in a new thread/)).toBeVisible();
    expect(
      screen.getByRole("group", { name: "Side task: Fix stale install docs" }),
    ).toHaveTextContent("Fix stale install docs");
    expect(screen.queryByRole("button", { name: /^Thread:/ })).not.toBeInTheDocument();
  });
});
