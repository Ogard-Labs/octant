import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import { decodeAgentRunId, decodeAgentRunParentThreadId } from "@octant/contracts";
import { EnvironmentSubagents } from "./EnvironmentSubagents";

const parentThreadId = decodeAgentRunParentThreadId("20000000-0000-4000-8000-000000000001");
const completedRunId = decodeAgentRunId("30000000-0000-4000-8000-000000000001");
const liveRunId = decodeAgentRunId("50000000-0000-4000-8000-000000000001");
const reviewRunId = decodeAgentRunId("60000000-0000-4000-8000-000000000001");

const unusedClientMethod = (): Promise<never> =>
  Promise.reject(new Error("AgentRun client method is unused in this fixture"));

function environmentClient(
  input: Pick<AgentRunClient, "conversation" | "parentSummary">,
): AgentRunClient {
  return {
    conversation: input.conversation,
    parentSummary: input.parentSummary,
    center: unusedClientMethod,
    acknowledge: unusedClientMethod,
    cancel: unusedClientMethod,
    steer: unusedClientMethod,
    retry: unusedClientMethod,
    resume: unusedClientMethod,
    usageResume: unusedClientMethod,
    snapshotCanvas: unusedClientMethod,
  };
}

describe("EnvironmentSubagents", () => {
  it("draws no row for a thread that has delegated nothing", async () => {
    const parentSummary = vi.fn(async () => ({ parentThreadId, entries: [] }));
    const { container } = render(
      <EnvironmentSubagents
        client={environmentClient({ conversation: unusedClientMethod, parentSummary })}
        threadId={String(parentThreadId)}
      />,
    );

    await waitFor(() => expect(parentSummary).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("claims nothing before the first read has answered", () => {
    const { container } = render(
      <EnvironmentSubagents
        client={environmentClient({
          conversation: unusedClientMethod,
          parentSummary: () => new Promise(() => {}),
        })}
        threadId={String(parentThreadId)}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("lists each running subagent with its provider mark and opens the chosen one in Agents", async () => {
    const user = userEvent.setup();
    const onOpenAgents = vi.fn();
    render(
      <EnvironmentSubagents
        client={summaryClient([
          entry(liveRunId, "running", { required: false, acknowledged: false }, CODEX),
          entry(otherLiveRunId, "running", { required: false, acknowledged: false }, CLAUDE),
          entry(reviewRunId, "completed", { required: true, acknowledged: false }),
          entry(completedRunId, "completed", { required: true, acknowledged: true }),
          entry(thirdFinishedRunId, "completed", { required: true, acknowledged: true }),
        ])}
        onOpenAgents={onOpenAgents}
        providers={providers}
        threadId={String(parentThreadId)}
      />,
    );

    await user.click(
      await screen.findByRole("button", { name: "Open Agents, 2 working · 1 to review · 2 done" }),
    );
    expect(onOpenAgents).toHaveBeenLastCalledWith();
    const first = await screen.findByRole("button", {
      name: new RegExp(
        `^Task ${String(liveRunId)}\\. Codex, GPT Astra, Working, 4m.*Open in Agents$`,
      ),
    });
    const second = screen.getByRole("button", {
      name: new RegExp(
        `^Task ${String(otherLiveRunId)}\\. Claude, Opus Sonata, Working, 4m.*Open in Agents$`,
      ),
    });
    expect(first.querySelector("svg[data-driver-kind='codex']")).not.toBeNull();
    expect(second.querySelector("svg[data-driver-kind='claude']")).not.toBeNull();
    expect(
      within(screen.getByRole("list", { name: "Working agents" })).getAllByRole("listitem"),
    ).toHaveLength(2);
    // What came before stands open, and folds away under its name.
    expect(
      within(screen.getByRole("list", { name: "Previous agents" })).getAllByRole("listitem"),
    ).toHaveLength(3);
    const previous = screen.getByRole("button", { name: "Previous agents, 3" });
    await user.click(previous);
    expect(screen.queryByRole("list", { name: "Previous agents" })).toBeNull();
    await user.click(previous);

    await user.click(first);
    expect(onOpenAgents).toHaveBeenCalledWith(String(liveRunId));
    await user.click(
      screen.getByRole("button", { name: new RegExp(`^Task ${String(reviewRunId)}`) }),
    );
    expect(onOpenAgents).toHaveBeenLastCalledWith(String(reviewRunId));
  });

  it("keeps a waiting agent's state and elapsed time visible alongside running work", async () => {
    render(
      <EnvironmentSubagents
        client={summaryClient([
          entry(liveRunId, "running", { required: false, acknowledged: false }),
          entry(otherLiveRunId, "waiting", { required: false, acknowledged: false }, CLAUDE),
        ])}
        onOpenAgents={vi.fn()}
        providers={providers}
        threadId={String(parentThreadId)}
      />,
    );
    const waiting = await screen.findByRole("button", { name: /Claude, Opus Sonata, Waiting, 4m/ });
    expect(waiting).toHaveTextContent(/Waiting.*4m$/);
    // Ember is for what waits on the person, and simply working needs no word.
    expect(waiting.querySelector(".status-mark")).toHaveAttribute("data-tone", "held");
    const working = screen.getByRole("button", { name: /Working, 4m/ });
    expect(working).not.toHaveTextContent("Working");
    expect(working.querySelector(".status-mark")).toHaveAttribute("data-tone", "progress");
    expect(screen.getByRole("list", { name: "Working agents" }).firstElementChild).toContainElement(
      waiting,
    );
  });

  it("shows no mark or model for a running subagent whose host reported no route", async () => {
    render(
      <EnvironmentSubagents
        client={summaryClient([
          entry(liveRunId, "running", { required: false, acknowledged: false }),
        ])}
        onOpenAgents={vi.fn()}
        providers={providers}
        threadId={String(parentThreadId)}
      />,
    );

    const row = await screen.findByRole("button", {
      name: new RegExp(`^Task ${String(liveRunId)}\\. Working, 4m.*Open in Agents$`),
    });
    expect(row.querySelector("svg[data-driver-kind]")).toBeNull();
    expect(row).not.toHaveAttribute("title", expect.stringContaining("Codex"));
  });

  it("lists running agents first, then Previous agents with how long each ran, newest first, and Show N more, with Stop in an active row's menu", async () => {
    const user = userEvent.setup();
    const onOpenAgents = vi.fn();
    const cancel = vi.fn(async () => ({ status: "ok" as const }));
    const previous = Array.from({ length: 8 }, (_, index) => ({
      ...entry(
        decodeAgentRunId(`80000000-0000-4000-8000-00000000000${String(index)}`),
        "completed",
        { required: true, acknowledged: true },
        CODEX,
      ),
      createdAt: `2026-08-22T0${String(index)}:00:00Z`,
      updatedAt: `2026-08-22T0${String(index)}:12:30Z`,
    }));
    const client: AgentRunClient = {
      ...summaryClient([
        entry(liveRunId, "running", { required: false, acknowledged: false }, CODEX),
        ...previous,
      ]),
      cancel: cancel as never,
    };

    render(
      <EnvironmentSubagents
        client={client}
        onOpenAgents={onOpenAgents}
        providers={providers}
        threadId={String(parentThreadId)}
      />,
    );

    // Active agent is listed first, with Stop reachable in its row menu.
    const activeButton = await screen.findByRole("button", {
      name: new RegExp(`^Task ${String(liveRunId)}`),
    });
    expect(activeButton).toBeVisible();
    await user.click(screen.getByRole("button", { name: `More for Task ${String(liveRunId)}` }));
    await user.click(await screen.findByRole("menuitem", { name: "Stop" }));
    expect(cancel).toHaveBeenCalledWith({ runId: liveRunId, scope: "subtree" });

    // The newest six in view, and the rest under the row that keeps the keyboard.
    const inView = within(screen.getByRole("list", { name: "Previous agents" }));
    const rows = inView.getAllByRole("button");
    expect(rows).toHaveLength(6);
    expect(rows[0]).toHaveAccessibleName(
      new RegExp(`^Task ${String(previous[7]?.runId)}\\. .*Finished, 12m 30s`),
    );
    expect(rows[0]).toHaveTextContent(/12m$/);
    // A finished agent has nothing to stop, so its row is the one control.
    expect(screen.queryByRole("button", { name: /^More for Task 8/ })).toBeNull();
    const more = screen.getByRole("button", { name: "Show 2 more agents" });
    more.focus();
    await user.keyboard("{Enter}");
    expect(more).toHaveFocus();
    expect(
      screen.getByRole("button", { name: new RegExp(`^Task ${String(previous[0]?.runId)}`) }),
    ).toBeVisible();
  });
});

const CODEX = "55555555-5555-4555-8555-555555555555";
const CLAUDE = "66666666-6666-4666-8666-666666666666";
const otherLiveRunId = decodeAgentRunId("50000000-0000-4000-8000-000000000002");
const thirdFinishedRunId = decodeAgentRunId("30000000-0000-4000-8000-000000000002");
const providers = new Map([
  [
    CODEX,
    { driverKind: "codex", displayName: "Codex", models: new Map([["gpt-astra", "GPT Astra"]]) },
  ],
  [
    CLAUDE,
    {
      driverKind: "claude",
      displayName: "Claude",
      models: new Map([["opus-sonata", "Opus Sonata"]]),
    },
  ],
]);

function summaryClient(entries: ReadonlyArray<ReturnType<typeof entry>>): AgentRunClient {
  return environmentClient({
    conversation: unusedClientMethod,
    parentSummary: async () => ({ parentThreadId, entries }),
  });
}

function entry(
  runId: typeof liveRunId,
  lifecycleStatus: "running" | "waiting" | "completed",
  resultAcknowledgement: { readonly required: boolean; readonly acknowledged: boolean },
  provider?: string,
) {
  return {
    ...(provider === undefined
      ? {}
      : {
          route: {
            requestedProviderInstanceId: provider,
            requestedModelId: provider === CODEX ? "gpt-astra" : "opus-sonata",
            executionProviderInstanceId: provider,
            executionModelId: provider === CODEX ? "gpt-astra" : "opus-sonata",
            poolDerived: false,
          },
        }),
    createdAt: new Date(Date.now() - 4 * 60_000).toISOString(),
    runId,
    requestId: "40000000-0000-4000-8000-000000000001",
    parentThreadId,
    role: "review" as const,
    task: `Task ${String(runId)}`,
    lifecycleStatus,
    executionKind: "octant-managed" as const,
    usageQuality: "exact" as const,
    resultAcknowledgement,
    version: 2,
    updatedAt: "2026-08-23T00:00:00Z",
  };
}
