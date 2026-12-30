import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { decodeAgentRunCanvasSnapshotResult, decodeAgentRunCenterSummary } from "@octant/contracts";
import { AgentsCenter } from "./AgentsCenter";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";

const summary = decodeAgentRunCenterSummary({
  runId: "11111111-1111-4111-8111-111111111111",
  requestId: "22222222-2222-4222-8222-222222222222",
  parentThreadId: "33333333-3333-4333-8333-333333333333",
  parentThreadTitle: "Design chat",
  mode: "chat",
  role: "research",
  task: "Summarize the design",
  lifecycleStatus: "running",
  executionKind: "octant-managed",
  authority: {
    filesystem: false,
    shell: false,
    git: false,
    network: true,
    tools: true,
    subagents: false,
    executionPolicy: "plan",
    permissionPersistence: "current-session",
  },
  workspaceKind: "chat-virtual",
  usageQuality: "provider-reported",
  route: {
    requestedProviderInstanceId: "44444444-4444-4444-8444-444444444444",
    requestedModelId: "gpt-4o",
    executionProviderInstanceId: "44444444-4444-4444-8444-444444444444",
    executionModelId: "gpt-4o",
    poolDerived: false,
  },
  resultAcknowledgement: { required: false, acknowledged: false },
  version: 2,
  createdAt: "2026-08-01T10:00:00.000Z",
  updatedAt: "2026-08-01T10:01:00.000Z",
});

function createClient(overrides: Partial<AgentRunClient> = {}): AgentRunClient {
  return {
    center: vi.fn(async () => ({ items: [summary] })),
    conversation: vi.fn(),
    parentSummary: vi.fn(),
    snapshotCanvas: vi.fn(),
    acknowledge: vi.fn(),
    cancel: vi.fn(),
    steer: vi.fn(),
    retry: vi.fn(),
    resume: vi.fn(),
    usageResume: vi.fn(),
    ...overrides,
  };
}

describe("AgentsCenter", () => {
  it("opens on active work when the window has it, with the runs one choice away", async () => {
    const user = userEvent.setup();
    const activeWork = {
      hosts: [
        {
          hostId: "studio",
          name: "Studio",
          reach: "ready" as const,
          revision: 0,
          client: {
            read: async () => ({
              status: "answered" as const,
              work: { rows: [], truncated: false },
            }),
          },
        },
      ],
      canOpen: () => true,
      onOpen: () => undefined,
    };
    const { rerender } = render(<AgentsCenter activeWork={activeWork} client={createClient()} />);
    expect(await screen.findByText("No active work")).toBeVisible();
    expect(screen.queryByText("Summarize the design")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Runs" }));
    expect(await screen.findByText("Summarize the design")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Graph" }));
    expect(screen.queryByText("No active work")).toBeNull();
    rerender(<AgentsCenter activeWork={activeWork} client={createClient()} narrow />);
    // Narrow, all three choices stay; Active work is written short.
    expect(screen.getByRole("button", { name: "Graph" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Active work" })).toHaveTextContent(/^Active$/);
    await user.click(screen.getByRole("button", { name: "Active work" }));
    expect(screen.getByText("No active work")).toBeVisible();
  });

  it("follows up a completed managed child with its existing identity and version", async () => {
    const user = userEvent.setup();
    const item = { ...summary, lifecycleStatus: "completed" as const };
    const resume = vi.fn<AgentRunClient["resume"]>().mockResolvedValue({ kind: "run-updated" });
    render(
      <AgentsCenter
        client={createClient({ center: vi.fn(async () => ({ items: [item] })), resume })}
      />,
    );
    await user.click(await screen.findByRole("button", { name: summary.task }));
    await user.click(screen.getByRole("button", { name: "Follow up" }));
    await user.type(
      screen.getByRole("textbox", { name: "Follow-up message" }),
      "  Check recovery too.  ",
    );
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    expect(resume).toHaveBeenCalledExactlyOnceWith({
      runId: summary.runId,
      expectedVersion: 2,
      message: "Check recovery too.",
    });
  });

  it.each([
    { lifecycleStatus: "cancelled", executionKind: "octant-managed" },
    { lifecycleStatus: "completed", executionKind: "provider-native" },
  ])("does not offer a follow-up for $lifecycleStatus $executionKind children", async (state) => {
    const user = userEvent.setup();
    const item = decodeAgentRunCenterSummary({ ...summary, ...state });
    render(
      <AgentsCenter client={createClient({ center: vi.fn(async () => ({ items: [item] })) })} />,
    );
    await user.click(await screen.findByRole("button", { name: summary.task }));
    expect(screen.queryByRole("button", { name: "Follow up" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Follow-up message" })).not.toBeInTheDocument();
  });

  it("prevents duplicate follow-ups and keeps the draft when the host refuses", async () => {
    const user = userEvent.setup();
    let finish: ((result: Awaited<ReturnType<AgentRunClient["resume"]>>) => void) | undefined;
    const resume = vi.fn<AgentRunClient["resume"]>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const item = { ...summary, lifecycleStatus: "completed" as const };
    render(
      <AgentsCenter
        client={createClient({ center: vi.fn(async () => ({ items: [item] })), resume })}
      />,
    );
    await user.click(await screen.findByRole("button", { name: summary.task }));
    await user.click(screen.getByRole("button", { name: "Follow up" }));
    await user.type(
      screen.getByRole("textbox", { name: "Follow-up message" }),
      "  Keep my draft.  ",
    );
    await user.dblClick(screen.getByRole("button", { name: "Send follow-up" }));
    expect(resume).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();
    await act(async () =>
      finish?.({
        kind: "run-command-failed",
        message: "This follow-up exceeds the current spend ceiling.",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This follow-up exceeds the current spend ceiling.",
    );
    expect(screen.getByRole("textbox", { name: "Follow-up message" })).toHaveValue(
      "  Keep my draft.  ",
    );
    expect(screen.getByRole("button", { name: "Send follow-up" })).toBeEnabled();
  });

  it("keeps a new child's draft separate from the previous child's pending request", async () => {
    const user = userEvent.setup();
    let finish: ((result: Awaited<ReturnType<AgentRunClient["resume"]>>) => void) | undefined;
    const resume = vi.fn<AgentRunClient["resume"]>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const first = { ...summary, lifecycleStatus: "completed" as const };
    const second = decodeAgentRunCenterSummary({
      ...first,
      runId: "55555555-5555-4555-8555-555555555555",
      task: "Second child",
    });
    render(
      <AgentsCenter
        client={createClient({ center: vi.fn(async () => ({ items: [first, second] })), resume })}
      />,
    );
    await user.click(await screen.findByRole("button", { name: summary.task }));
    await user.click(screen.getByRole("button", { name: "Follow up" }));
    await user.type(screen.getByRole("textbox", { name: "Follow-up message" }), "First draft");
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    await user.click(screen.getByRole("button", { name: "Second child" }));
    await user.click(screen.getByRole("button", { name: "Follow up" }));
    expect(screen.getByRole("textbox", { name: "Follow-up message" })).toHaveValue("");
    await user.type(screen.getByRole("textbox", { name: "Follow-up message" }), "Second draft");
    await act(async () =>
      finish?.({ kind: "run-command-failed", message: "First child refused." }),
    );
    expect(screen.getByRole("textbox", { name: "Follow-up message" })).toHaveValue("Second draft");
    expect(screen.queryByText("First child refused.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send follow-up" })).toBeEnabled();
  });

  it.each(["waiting", "interrupted"])(
    "resumes a %s child without a follow-up message",
    async (lifecycleStatus) => {
      const user = userEvent.setup();
      const resume = vi.fn<AgentRunClient["resume"]>().mockResolvedValue({ kind: "run-updated" });
      const item = decodeAgentRunCenterSummary({ ...summary, lifecycleStatus });
      render(
        <AgentsCenter
          client={createClient({ center: vi.fn(async () => ({ items: [item] })), resume })}
        />,
      );
      await user.click(await screen.findByRole("button", { name: summary.task }));
      expect(screen.queryByRole("button", { name: "Follow up" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Resume" }));
      expect(resume).toHaveBeenCalledExactlyOnceWith({ runId: summary.runId, expectedVersion: 2 });
    },
  );

  it("offers resume after a recoverable provider process death", async () => {
    const item = {
      ...summary,
      lifecycleStatus: "interrupted" as const,
      recoveryReason: "provider-process-death" as const,
    };
    render(
      <AgentsCenter client={createClient({ center: vi.fn(async () => ({ items: [item] })) })} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: summary.task }));
    expect(screen.getByRole("button", { name: /^Resume$/ })).toBeVisible();
  });

  it("lists a waiting run apart, says it starts by itself, and offers no Resume or note", async () => {
    const waiting = {
      ...summary,
      lifecycleStatus: "waiting" as const,
      recoveryReason: "provider-capacity-saturated",
      heldBeforeStart: true as const,
      startsByItself: true as const,
      usageQuality: "unavailable" as const,
    };
    render(
      <AgentsCenter client={createClient({ center: vi.fn(async () => ({ items: [waiting] })) })} />,
    );
    expect(await screen.findByRole("region", { name: "Waiting" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Working" })).toBeNull();
    expect(screen.getByText("Agents of the threads open in this window.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: summary.task }));
    const details = screen.getByRole("region", { name: "Agent run details" });
    expect(details).toHaveTextContent("Waiting for a free place. It starts by itself.");
    expect(details).not.toHaveTextContent(/saturated|Not required|Unavailable|No usage/);
    expect(within(details).queryByRole("button", { name: /Resume|Send note/ })).toBeNull();
  });

  it("closes the details on Escape and goes back to the run, but not from a note being written", async () => {
    const user = userEvent.setup();
    render(<AgentsCenter client={createClient()} />);
    const row = await screen.findByRole("button", { name: summary.task });
    await user.click(row);
    await user.type(
      screen.getByRole("textbox", { name: "Send it a note" }),
      "Look at costs{Escape}",
    );
    expect(screen.getByRole("region", { name: "Agent run details" })).toBeVisible();
    await user.clear(screen.getByRole("textbox", { name: "Send it a note" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Agent run details" })).toBeNull();
    expect(screen.getByRole("button", { name: summary.task })).toHaveFocus();
  });

  it("closes the details on Escape after a click on their words, and after Filter was used", async () => {
    const user = userEvent.setup();
    render(<AgentsCenter client={createClient()} />);
    const row = await screen.findByRole("button", { name: summary.task });
    const details = () => screen.queryByRole("region", { name: "Agent run details" });

    await user.click(row);
    await user.click(details() as HTMLElement);
    expect(document.body).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(details()).toBeNull();

    await user.click(row);
    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Active" }));
    await user.keyboard("{Escape}");
    // The first Escape belongs to the menu.
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(details()).toBeVisible();
    await user.keyboard("{Escape}");
    expect(details()).toBeNull();
  });

  it("does not offer steering on a completed run", async () => {
    const item = { ...summary, lifecycleStatus: "completed" as const };
    render(
      <AgentsCenter client={createClient({ center: vi.fn(async () => ({ items: [item] })) })} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Filter" }));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "History" }));
    await userEvent.click(await screen.findByRole("button", { name: summary.task }));
    expect(screen.queryByRole("button", { name: "Send note" })).not.toBeInTheDocument();
  });

  it("offers retry instead of resume when restart lost resumable execution", async () => {
    const item = {
      ...summary,
      lifecycleStatus: "interrupted" as const,
      recoveryReason: "restart-without-resumable-execution" as const,
    };
    render(
      <AgentsCenter client={createClient({ center: vi.fn(async () => ({ items: [item] })) })} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: summary.task }));
    expect(screen.queryByRole("button", { name: /^Resume$/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Retry$/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Send note" })).not.toBeInTheDocument();
    expect(screen.getByText("Stopped when Octant restarted. Retry to run it again.")).toBeVisible();
  });

  it("shows a loading state while the center query is in flight", () => {
    render(
      <AgentsCenter
        client={createClient({
          center: vi.fn(() => new Promise(() => {})) as AgentRunClient["center"],
        })}
      />,
    );
    expect(screen.getByText("Loading agents")).toBeInTheDocument();
  });

  it("shows an empty state when no runs match the filters", async () => {
    render(<AgentsCenter client={createClient({ center: vi.fn(async () => ({ items: [] })) })} />);
    const title = await screen.findByText("No agent runs yet");
    expect(title.closest("[role='status']")).toHaveClass("surface-empty");
    expect(
      screen.getByText(/Agents appear here when a thread hands off part of its work/),
    ).toBeVisible();
  });

  it("offers search and filters only once there are runs to filter", async () => {
    render(<AgentsCenter client={createClient({ center: vi.fn(async () => ({ items: [] })) })} />);
    await screen.findByText("No agent runs yet");
    expect(screen.queryByRole("group", { name: "Agents controls" })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Search tasks, roles, threads")).not.toBeInTheDocument();
  });

  it("opens a parent thread without creating another hierarchy", async () => {
    const onOpenThread = vi.fn();
    render(
      <AgentsCenter client={createClient()} onOpenThread={onOpenThread} projectNames={new Map()} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Open thread" }));
    expect(onOpenThread).toHaveBeenCalledWith({
      mode: "chat",
      threadId: String(summary.parentThreadId),
      title: summary.parentThreadTitle,
    });
  });

  it("narrows runs from one Filter menu that counts active choices and resets them", async () => {
    const user = userEvent.setup();
    render(<AgentsCenter client={createClient()} />);
    expect(await screen.findByText(summary.task)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "History" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Filter" }));
    expect(await screen.findByRole("group", { name: "Status" })).toBeVisible();
    expect(screen.getByRole("group", { name: "Threads" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Reset filters" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("menuitemradio", { name: "History" }));
    expect(await screen.findByText("No agent runs match.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filter, 1 active" })).toBeVisible();
    await user.click(screen.getByRole("menuitemradio", { name: "Folder threads" }));
    expect(screen.getByRole("button", { name: "Filter, 2 active" })).toBeVisible();

    await user.click(screen.getByRole("menuitem", { name: "Reset filters" }));
    expect(screen.getByRole("button", { name: "Filter" })).toBeVisible();
    expect(await screen.findByText(summary.task)).toBeInTheDocument();
  });

  it("keeps Open thread in the row for keyboard focus but out of its resting controls", async () => {
    render(<AgentsCenter client={createClient()} onOpenThread={vi.fn()} />);
    const open = await screen.findByRole("button", { name: "Open thread" });
    // The stylesheet reveals this group while the row is hovered or focused
    // and always on touch; at rest it is transparent but still in the tab order.
    expect(open.parentElement).toHaveClass("page-row__actions--quiet");
    open.focus();
    expect(open).toHaveFocus();
  });

  it("lists what is under way before what has ended, each run with its state and what it used", async () => {
    const stopped = decodeAgentRunCenterSummary({
      ...summary,
      runId: "55555555-5555-4555-8555-555555555555",
      task: "Check the design",
      lifecycleStatus: "completed",
      createdAt: "2026-08-01T10:00:00.000Z",
      updatedAt: "2026-08-01T10:12:00.000Z",
      usage: { inputTokens: 12_000, outputTokens: 3_000 },
    });
    render(
      <AgentsCenter
        client={createClient({ center: vi.fn(async () => ({ items: [stopped, summary] })) })}
      />,
    );
    const ended = await screen.findByRole("region", { name: "Ended" });
    const working = screen.getByRole("region", { name: "Working" });
    expect(working.compareDocumentPosition(ended)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(working).getByRole("button", { name: summary.task })).toBeVisible();
    const row = within(ended).getByRole("button", { name: "Check the design" });
    expect(row).toHaveTextContent("Finished");
    expect(row).toHaveTextContent("15k tokens");
    expect(row).toHaveAccessibleDescription(/Design chat .*Finished/);
  });

  it("leaves usage out for a run whose provider reported none, and says a measured zero", async () => {
    const unreported = decodeAgentRunCenterSummary({ ...summary, usageQuality: "unavailable" });
    const measured = decodeAgentRunCenterSummary({
      ...summary,
      runId: "55555555-5555-4555-8555-555555555555",
      task: "Check the design",
      usage: { inputTokens: 0, outputTokens: 0 },
    });
    render(
      <AgentsCenter
        client={createClient({ center: vi.fn(async () => ({ items: [unreported, measured] })) })}
      />,
    );
    expect(await screen.findByRole("button", { name: summary.task })).not.toHaveTextContent(
      /tokens|usage/i,
    );
    expect(screen.getByRole("button", { name: measured.task })).toHaveTextContent("0 tokens");
  });

  it("names a run's Project on its row, and nothing where it has none", async () => {
    const other = decodeAgentRunCenterSummary({
      ...summary,
      runId: "66666666-6666-4666-8666-666666666666",
      task: "Review the plan",
      projectId: "77777777-7777-4777-8777-777777777777",
    });
    render(
      <AgentsCenter
        client={createClient({ center: vi.fn(async () => ({ items: [summary, other] })) })}
        projectNames={new Map([["77777777-7777-4777-8777-777777777777", "Storefront"]])}
      />,
    );
    expect(await screen.findByRole("button", { name: other.task })).toHaveTextContent("Storefront");
    expect(screen.getByRole("button", { name: summary.task })).not.toHaveTextContent("No Project");
  });

  it("says a search matched nothing in one line with Clear search as its way back", async () => {
    const user = userEvent.setup();
    render(<AgentsCenter client={createClient()} />);
    expect(await screen.findByText(summary.task)).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox"), "zzqx");
    expect(await screen.findByText("No agent runs match.")).toBeInTheDocument();
    const clear = screen.getByRole("button", { name: "Clear search" });
    expect(clear).toHaveAttribute("data-variant", "link");
    expect(screen.getByRole("searchbox")).toBeVisible();

    await user.click(clear);
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(await screen.findByText(summary.task)).toBeInTheDocument();
  });

  it("stays a search with no match until the whole list is back", async () => {
    const user = userEvent.setup();
    // A host that narrows by the search itself, so its answer has no rows.
    const center = vi.fn(async (query: { readonly search?: string }) => ({
      items: query.search === undefined || query.search === "" ? [summary] : [],
    }));
    render(<AgentsCenter client={createClient({ center })} />);
    expect(await screen.findByText(summary.task)).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox"), "zzqx");
    await user.click(await screen.findByRole("button", { name: "Clear search" }));

    // The rows on screen still answer the search for a moment: the bar and
    // the no-match line stay, and the page does not say there are no agents.
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByText("No agent runs match.")).toBeVisible();
    expect(screen.queryByText(/Agents appear here/)).toBeNull();
    expect(await screen.findByText(summary.task)).toBeInTheDocument();
    expect(screen.queryByText("No agent runs match.")).toBeNull();
  });

  it("keeps the rows on screen while a changed filter is in flight", async () => {
    const user = userEvent.setup();
    let settleSecond: ((value: { readonly items: readonly [] }) => void) | undefined;
    const center = vi
      .fn()
      .mockResolvedValueOnce({ items: [summary] })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            settleSecond = resolve as never;
          }),
      );
    render(<AgentsCenter client={createClient({ center })} />);
    expect(await screen.findByText(summary.task)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "History" }));

    // The previous answer stays until the new one arrives; marking the list
    // busy is the feedback, not a full-pane loading screen.
    expect(screen.getByText(summary.task)).toBeInTheDocument();
    expect(screen.queryByText("Loading agents")).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: /agent runs$/ })).toHaveAttribute("aria-busy", "true");

    settleSecond?.({ items: [] });
    expect(await screen.findByText("No agent runs match.")).toBeInTheDocument();
  });

  it("asks before it stops a live run, names the run and says what is lost", async () => {
    const user = userEvent.setup();
    const cancel = vi.fn(async () => ({ results: [] }));
    render(<AgentsCenter client={createClient({ cancel })} />);
    await user.click(await screen.findByRole("button", { name: "Summarize the design" }));

    const question = () => screen.queryByRole("dialog", { name: "Stop “Summarize the design”?" });
    await user.click(await screen.findByRole("button", { name: "Stop run…" }));
    const asked = await screen.findByRole("dialog", { name: "Stop “Summarize the design”?" });
    expect(asked).toHaveTextContent(/any agents it started/);
    expect(asked).toHaveTextContent(/is lost, and a stopped run cannot be resumed/);
    await user.click(within(asked).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(question()).toBeNull());
    expect(cancel).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Stop run…" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Stop run" }),
    );
    expect(cancel).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "11111111-1111-4111-8111-111111111111" }),
    );
    await waitFor(() => expect(question()).toBeNull());
  });

  it("does not carry a stop confirmation onto the run selected next", async () => {
    const user = userEvent.setup();
    const cancel = vi.fn(async () => ({ results: [] }));
    const finished = decodeAgentRunCenterSummary({
      ...summary,
      runId: "55555555-5555-4555-8555-555555555555",
      task: "Audit the copy",
      lifecycleStatus: "completed",
      version: 3,
    });
    render(
      <AgentsCenter
        client={createClient({
          center: vi.fn(async () => ({ items: [summary, finished] })),
          cancel,
        })}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Summarize the design" }));
    await user.click(await screen.findByRole("button", { name: "Stop run…" }));
    await screen.findByRole("dialog", { name: "Stop “Summarize the design”?" });

    // The page behind the question is out of reach, so its row is pressed directly.
    fireEvent.click(screen.getByRole("button", { name: "Audit the copy", hidden: true }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("button", { name: "Stop run…" })).not.toBeInTheDocument();
    expect(cancel).not.toHaveBeenCalled();
  });

  it("offers a finished run only the actions its lifecycle allows", async () => {
    const user = userEvent.setup();
    const finished = decodeAgentRunCenterSummary({
      ...summary,
      lifecycleStatus: "completed",
      version: 3,
    });
    render(
      <AgentsCenter
        client={createClient({ center: vi.fn(async () => ({ items: [finished] })) })}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Summarize the design" }));

    expect(screen.queryByRole("button", { name: "Stop run…" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
  });

  it("shows unavailable copy when the center query fails", async () => {
    render(
      <AgentsCenter
        client={createClient({
          center: vi.fn(async () => {
            throw new Error("Agents Center is unavailable right now.");
          }),
        })}
      />,
    );
    expect(await screen.findByText("Agents are unavailable")).toBeInTheDocument();
  });

  it("offers Graph next to List and shows the parent thread above the run", async () => {
    const user = userEvent.setup();
    render(<AgentsCenter client={createClient()} />);
    expect(await screen.findByRole("list", { name: /agent runs$/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Graph" }));

    expect(screen.queryByRole("list", { name: /agent runs$/ })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Agent run graph" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Design chat thread" })).toBeVisible();
    expect(screen.getByRole("button", { name: summary.task })).toBeVisible();
  });

  it("selecting a graph card opens the same detail pane as the list", async () => {
    const user = userEvent.setup();
    render(<AgentsCenter client={createClient()} />);
    await user.click(await screen.findByRole("button", { name: "Graph" }));
    await user.click(screen.getByRole("button", { name: summary.task }));
    expect(screen.getByRole("region", { name: "Agent run details" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Agent run details" })).toHaveTextContent(
      "Design chat",
    );
  });

  it("saves the graph as a Canvas for the only parent thread", async () => {
    const user = userEvent.setup();
    const snapshotCanvas = vi.fn(async () =>
      decodeAgentRunCanvasSnapshotResult({
        kind: "accepted",
        canvasId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        versionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        title: "Design chat agent graph",
        originThreadId: summary.parentThreadId,
        mode: "chat",
        projectId: "77777777-7777-4777-8777-777777777777",
      }),
    );
    const onOpenCanvas = vi.fn();
    render(<AgentsCenter client={createClient({ snapshotCanvas })} onOpenCanvas={onOpenCanvas} />);
    await user.click(await screen.findByRole("button", { name: "Graph" }));
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Save as artifact" }));
    expect(snapshotCanvas).toHaveBeenCalledWith(summary.parentThreadId);
    expect(await screen.findByText("Saved the graph as an artifact.")).toBeVisible();
    expect(onOpenCanvas).toHaveBeenCalledWith({
      mode: "chat",
      title: "Design chat agent graph",
      canvasId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      projectId: "77777777-7777-4777-8777-777777777777",
    });
  });

  it("asks the user to select a run when the graph has more than one parent thread", async () => {
    const user = userEvent.setup();
    const other = decodeAgentRunCenterSummary({
      ...summary,
      runId: "21111111-1111-4111-8111-111111111111",
      parentThreadId: "55555555-5555-4555-8555-555555555555",
      parentThreadTitle: "Implement auth",
      task: "Code work",
    });
    const snapshotCanvas = vi.fn();
    render(
      <AgentsCenter
        client={createClient({
          center: vi.fn(async () => ({ items: [summary, other] })),
          snapshotCanvas,
        })}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Graph" }));
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Save as artifact" }));
    expect(snapshotCanvas).not.toHaveBeenCalled();
    expect(await screen.findByText("Select a run first.")).toBeVisible();
  });

  it("saves the selected run parent thread when the graph has several trees", async () => {
    const user = userEvent.setup();
    const other = decodeAgentRunCenterSummary({
      ...summary,
      runId: "21111111-1111-4111-8111-111111111111",
      parentThreadId: "55555555-5555-4555-8555-555555555555",
      parentThreadTitle: "Implement auth",
      task: "Code work",
    });
    const snapshotCanvas = vi.fn(async () =>
      decodeAgentRunCanvasSnapshotResult({
        kind: "accepted",
        canvasId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        versionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        title: "Implement auth agent graph",
        originThreadId: other.parentThreadId,
        mode: "chat",
        projectId: "77777777-7777-4777-8777-777777777777",
      }),
    );
    render(
      <AgentsCenter
        client={createClient({
          center: vi.fn(async () => ({ items: [summary, other] })),
          snapshotCanvas,
        })}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Graph" }));
    await user.click(screen.getByRole("button", { name: "Code work" }));
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Save as artifact" }));
    expect(snapshotCanvas).toHaveBeenCalledWith(other.parentThreadId);
  });

  it("keeps Graph beside List when Agents Center is narrow", async () => {
    render(<AgentsCenter client={createClient()} narrow />);
    expect(await screen.findByRole("list", { name: /agent runs$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Graph" })).toBeInTheDocument();
  });
  it("graphs a grandchild under the run that launched it", async () => {
    const user = userEvent.setup();
    const child = decodeAgentRunCenterSummary({
      ...summary,
      runId: "21111111-1111-4111-8111-111111111111",
      parentRunId: String(summary.runId),
      task: "Review findings",
      role: "review",
      createdAt: "2026-08-01T10:02:00.000Z",
    });
    const grandchild = decodeAgentRunCenterSummary({
      ...summary,
      runId: "31111111-1111-4111-8111-111111111111",
      parentRunId: String(child.runId),
      task: "Tighten the review",
      createdAt: "2026-08-01T10:03:00.000Z",
    });
    render(
      <AgentsCenter
        client={createClient({
          center: vi.fn(async () => ({ items: [summary, child, grandchild] })),
        })}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Graph" }));
    expect(screen.getByRole("button", { name: "Design chat thread" })).toBeVisible();
    expect(screen.getByRole("button", { name: summary.task })).toBeVisible();
    expect(screen.getByRole("button", { name: "Review findings" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Tighten the review" })).toBeVisible();
  });

  it("keeps the graph thread card inert when there is no thread to open", async () => {
    const user = userEvent.setup();
    render(<AgentsCenter client={createClient()} />);

    await user.click(await screen.findByRole("button", { name: "Graph" }));

    expect(screen.getByRole("button", { name: "Design chat thread" })).toBeDisabled();
  });

  it("opens the parent thread from the graph thread card", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    render(<AgentsCenter client={createClient()} onOpenThread={onOpenThread} />);

    await user.click(await screen.findByRole("button", { name: "Graph" }));
    await user.click(screen.getByRole("button", { name: "Design chat thread" }));

    expect(onOpenThread).toHaveBeenCalledWith({
      mode: "chat",
      threadId: String(summary.parentThreadId),
      title: summary.parentThreadTitle,
    });
  });
});
