import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AgentHierarchyPanel, type SubagentWorker } from "./AgentHierarchyPanel";
import type { AgentHierarchyInputEntry } from "./buildAgentHierarchyModel";
import { decodeAgentRunId } from "@octant/contracts/agent-run";
import { observedChildFixture } from "./agentActivityFixtures";

const entries: ReadonlyArray<AgentHierarchyInputEntry> = [
  {
    runId: "run-live",
    role: "research",
    task: "Active research",
    lifecycleStatus: "running",
    executionKind: "octant-managed",
    usageQuality: "provider-reported",
    resultAcknowledgement: { required: false, acknowledged: false },
    route: {
      requestedProviderInstanceId: "provider-a",
      requestedModelId: "gpt-6-astra",
      executionProviderInstanceId: "provider-a",
      executionModelId: "gpt-6-astra",
      poolDerived: false,
    },
    version: 2,
    updatedAt: "2026-08-01T15:01:00.000Z",
  },
  {
    runId: "run-older",
    role: "review",
    task: "Older review",
    lifecycleStatus: "completed",
    executionKind: "octant-managed",
    usageQuality: "estimated",
    resultAcknowledgement: { required: true, acknowledged: true },
    version: 3,
    updatedAt: "2026-08-01T15:00:00.000Z",
  },
  {
    runId: "run-newer",
    role: "review",
    task: "Newer review",
    lifecycleStatus: "completed",
    executionKind: "provider-native",
    usageQuality: "estimated",
    resultAcknowledgement: { required: true, acknowledged: false },
    version: 4,
    updatedAt: "2026-08-01T15:02:00.000Z",
  },
];

describe("AgentHierarchyPanel", () => {
  it("lists working subagents apart from finished ones, newest finished first", () => {
    render(<AgentHierarchyPanel entries={entries} creationPosture="automatic" />);

    const working = screen.getByRole("region", { name: "Working" });
    expect(
      within(working).getByRole("group", {
        name: /^Active research\. Working, Research, provider-a, GPT 6 Astra/,
      }),
    ).toBeVisible();
    const finished = screen.getByRole("region", { name: "Finished" });
    const rows = within(finished).getAllByRole("group");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Newer review"),
      expect.stringContaining("Older review"),
    ]);
    // Only the result nobody has looked at yet asks for review, in words.
    expect(rows[0]).toHaveTextContent("Needs review");
    expect(rows[1]).not.toHaveTextContent("Needs review");
  });

  it("says once in its head who waits on the person", () => {
    const [live] = entries;
    if (live === undefined) throw new Error("fixture lost its working row");
    const asking = { ...live, runId: "run-asking", lifecycleStatus: "waiting" as const };
    const held = { ...asking, runId: "run-held", startsByItself: true as const };
    const { rerender } = render(<AgentHierarchyPanel entries={[...entries, asking, held]} />);
    expect(screen.getByText("1 working, 1 waiting, 2 finished")).toBeVisible();
    expect(screen.getByText("1 is waiting for you")).toBeVisible();

    rerender(<AgentHierarchyPanel entries={[asking]} />);
    expect(screen.getAllByText(/waiting/, { selector: "header p" })).toHaveLength(1);
    expect(screen.getByText("1 is waiting for you")).toBeVisible();
  });

  it("does not ask to review a result the host already handed to the thread's agent", () => {
    const unreviewed = entries[2];
    if (unreviewed === undefined) throw new Error("fixture lost its unreviewed row");
    render(
      <AgentHierarchyPanel
        entries={[
          {
            ...unreviewed,
            runId: "run-delivered",
            task: "Delivered review",
            resultDeliveryOutcome: "delivered",
          },
          {
            ...unreviewed,
            runId: "run-consumed",
            task: "Consumed review",
            resultDeliveryOutcome: "consumed",
          },
          {
            ...unreviewed,
            runId: "run-failed",
            task: "Undelivered review",
            resultDeliveryOutcome: "failed",
          },
        ]}
      />,
    );

    expect(screen.getByRole("group", { name: /^Delivered review/ })).not.toHaveTextContent(
      "Needs review",
    );
    expect(screen.getByRole("group", { name: /^Consumed review/ })).not.toHaveTextContent(
      "Needs review",
    );
    expect(screen.getByRole("group", { name: /^Undelivered review/ })).toHaveTextContent(
      "Needs review",
    );
  });

  it("opens the subagent whose row is chosen", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<AgentHierarchyPanel entries={entries} onOpen={onOpen} />);

    await user.click(screen.getByRole("button", { name: /Newer review/ }));

    expect(onOpen).toHaveBeenCalledWith("run-newer");
  });

  it("offers the graph only when the caller keeps the choice and the thread has subagents", () => {
    const { rerender } = render(<AgentHierarchyPanel entries={entries} />);
    expect(screen.queryByRole("group", { name: "View" })).not.toBeInTheDocument();

    rerender(<AgentHierarchyPanel entries={[]} onViewChange={vi.fn()} view="graph" />);
    expect(screen.queryByRole("group", { name: "View" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("No agents yet");

    rerender(<AgentHierarchyPanel entries={entries} onViewChange={vi.fn()} view="list" />);
    expect(screen.getByRole("group", { name: "View" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Agent graph" })).not.toBeInTheDocument();
  });

  it("asks for the graph when Graph is chosen", async () => {
    const user = userEvent.setup();
    const onViewChange = vi.fn();
    render(<AgentHierarchyPanel entries={entries} onViewChange={onViewChange} view="list" />);

    await user.click(screen.getByRole("button", { name: "Graph" }));

    expect(onViewChange).toHaveBeenCalledWith("graph");
  });

  it("draws the thread's subagents as cards that say what each waits for, and opens one", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const live = entries[0];
    if (live === undefined) throw new Error("fixture lost its working row");
    render(
      <AgentHierarchyPanel
        entries={[
          { ...live, runId: "tokens", task: "Color tokens", lifecycleStatus: "completed" },
          { ...live, runId: "toggle", task: "Theme toggle" },
          {
            ...live,
            runId: "verify",
            task: "Verify and open PR",
            lifecycleStatus: "waiting",
            recoveryReason: "waiting-on-dependencies",
            dependsOn: ["tokens", "toggle"],
            normalizedReasoning: "high",
          },
        ]}
        onOpen={onOpen}
        onViewChange={vi.fn()}
        providers={new Map([["provider-a", { driverKind: "codex", displayName: "Codex" }]])}
        view="graph"
      />,
    );

    const graph = screen.getByRole("group", { name: "Agent graph" });
    // The graph replaces the two list sections; it does not sit beside them.
    expect(screen.queryByRole("region", { name: "Working" })).not.toBeInTheDocument();
    expect(within(graph).getAllByRole("button")).toHaveLength(3);
    const verify = within(graph).getByRole("button", { name: /Verify and open PR/ });
    expect(verify).toHaveTextContent("GPT 6 Astra");
    expect(verify).toHaveTextContent("high · Research");
    expect(verify).toHaveTextContent("Waiting on 1");
    expect(verify).toHaveTextContent("Runs after Color tokens, Theme toggle.");
    expect(verify.querySelector('[data-driver-kind="codex"]')).not.toBeNull();
    // One arrow per wait.
    expect(graph.querySelectorAll('path[data-kind="after"]')).toHaveLength(2);

    await user.click(verify);

    expect(onOpen).toHaveBeenCalledWith("verify");
  });

  it("names each list row's provider and the model the picker shows", () => {
    const [live] = entries;
    const route = (provider: string, model: string) => ({
      requestedProviderInstanceId: provider,
      requestedModelId: model,
      executionProviderInstanceId: provider,
      executionModelId: model,
      poolDerived: false,
    });
    render(
      <AgentHierarchyPanel
        entries={
          [
            { ...live, runId: "a", task: "Check A", route: route("provider-a", "gpt-astra") },
            { ...live, runId: "b", task: "Check B", route: route("provider-b", "opus-sonata") },
            { ...live, runId: "c", task: "Check C", route: undefined },
          ] as ReadonlyArray<AgentHierarchyInputEntry>
        }
        providers={
          new Map([
            [
              "provider-a",
              {
                driverKind: "codex",
                displayName: "Codex",
                models: new Map([["gpt-astra", "GPT Astra"]]),
              },
            ],
            [
              "provider-b",
              {
                driverKind: "claude",
                displayName: "Claude",
                models: new Map([["opus-sonata", "Opus Sonata"]]),
              },
            ],
          ])
        }
      />,
    );

    const working = screen.getByRole("region", { name: "Working" });
    const [a, b, c] = within(working).getAllByRole("group");
    expect(a).toHaveTextContent("GPT Astra");
    expect(a).toHaveAccessibleName(/Codex, GPT Astra/);
    expect(b).toHaveTextContent("Opus Sonata");
    expect(b).toHaveAccessibleName(/Claude, Opus Sonata/);
    // A run that reported no route borrows no model from the thread.
    expect(c).toHaveAccessibleName(/Model unknown/);
  });

  it("nests a provider-started subagent under the run that started it, with no separate section", () => {
    const parent = "22222222-2222-4222-8222-222222222222";
    render(
      <AgentHierarchyPanel
        entries={[{ ...entries[0], runId: parent } as AgentHierarchyInputEntry]}
        observations={[
          observedChildFixture({ parentRunId: decodeAgentRunId(parent) }),
          observedChildFixture({
            observationId: "grandchild",
            childAgentId: "child-two",
            parentChildAgentId: "child-one",
            task: "Read tests",
          }),
        ]}
        providers={
          new Map([
            ["55555555-5555-4555-8555-555555555555", { driverKind: "codex", displayName: "Codex" }],
          ])
        }
      />,
    );
    expect(screen.queryByRole("region", { name: "Observed children" })).not.toBeInTheDocument();
    const working = screen.getByRole("region", { name: "Working" });
    expect(screen.getByText("3 working")).toBeVisible();
    const rows = within(working).getAllByRole("listitem");
    expect(
      rows.map((row) => [row.textContent?.slice(0, 10), row.style.paddingInlineStart]),
    ).toEqual([
      ["Active res", "0px"],
      ["Inspect pa", "16px"],
      ["Read tests", "32px"],
    ]);
    expect(within(rows[1] as HTMLElement).getByRole("group")).toHaveAccessibleName(
      /Started by Codex/,
    );
  });

  it("says why no arrows are drawn when no agent waits for another", () => {
    const live = entries[0] as AgentHierarchyInputEntry;
    const panel = (dependsOn: ReadonlyArray<string>) => (
      <AgentHierarchyPanel
        entries={[
          { ...live, runId: "a", task: "Read the numbers" },
          { ...live, runId: "b", task: "Read the plan", dependsOn },
        ]}
        onViewChange={vi.fn()}
        view="graph"
      />
    );
    const { rerender } = render(panel([]));
    expect(screen.getByText(/None of them waits for another/)).toBeVisible();
    rerender(panel(["a"]));
    expect(screen.queryByText(/None of them waits for another/)).toBeNull();
  });

  it("draws provider-started subagents as leaf cards, so a thread with only those offers the graph", () => {
    render(
      <AgentHierarchyPanel
        entries={[]}
        observations={[observedChildFixture()]}
        onViewChange={vi.fn()}
        view="graph"
      />,
    );
    const graph = screen.getByRole("group", { name: "Agent graph" });
    const card = within(graph).getByRole("button", { name: /Inspect parser/ });
    expect(card).toHaveTextContent("Started by 55555555-5555-4555-8555-555555555555");
    expect(graph.querySelectorAll('path[data-kind="after"]')).toHaveLength(0);
  });

  it("shows siblings in one compare group side by side with their facts and no ranking", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const live = entries[0] as AgentHierarchyInputEntry;
    render(
      <AgentHierarchyPanel
        entries={[
          { ...live, runId: "a", task: "Plan A", compareGroup: "plans" },
          {
            ...live,
            runId: "b",
            task: "Plan B",
            compareGroup: "plans",
            lifecycleStatus: "completed",
            createdAt: "2026-08-01T15:00:00.000Z",
          },
        ]}
        onOpen={onOpen}
      />,
    );
    const group = screen.getByRole("region", { name: "Compare plans" });
    // The group stays whole in Working while any member still works.
    expect(screen.getByRole("region", { name: "Working" })).toContainElement(group);
    const members = within(group).getAllByRole("button");
    expect(members.map((member) => member.textContent)).toEqual([
      expect.stringContaining("Plan A"),
      expect.stringContaining("Plan B"),
    ]);
    expect(members[1]).toHaveTextContent("provider-a");
    expect(members[1]).toHaveTextContent("gpt-6-astra");
    expect(members[1]).toHaveTextContent("Finished");
    expect(members[1]).toHaveTextContent("Ran 1m");
    await user.click(members[1] as HTMLElement);
    expect(onOpen).toHaveBeenCalledWith("b");
  });

  describe("on a coordinator", () => {
    const run = (
      runId: string,
      task: string,
      more: Partial<SubagentWorker["runs"][number]> = {},
    ) => ({
      runId,
      role: "implementation",
      task,
      lifecycleStatus: "running",
      needsReview: false,
      model: "gpt-6-astra",
      providerInstanceId: "provider-a",
      runsAfter: [],
      updatedAt: "2026-08-01T15:01:00.000Z",
      ...more,
    });
    const workers: ReadonlyArray<SubagentWorker> = [
      {
        threadId: "worker-a",
        title: "Add dark mode",
        provider: { driverKind: "codex", displayName: "Codex" },
        state: "working",
        runs: [
          run("a-1", "Color tokens", { lifecycleStatus: "completed" }),
          run("a-2", "Page styles", { runsAfter: [{ runId: "a-1", task: "Color tokens" }] }),
        ],
        runsTruncated: false,
      },
      {
        threadId: "worker-b",
        title: "Audit dependencies",
        state: "needs-you",
        runs: [],
        runsTruncated: false,
      },
    ];

    it("lists its workers with each one's state and how much it handed off, and opens one", async () => {
      const user = userEvent.setup();
      const onOpenWorker = vi.fn();
      render(<AgentHierarchyPanel entries={[]} onOpenWorker={onOpenWorker} workers={workers} />);

      const section = screen.getByRole("region", { name: "Workers" });
      expect(within(section).getByRole("heading", { name: "Workers" })).toBeVisible();
      expect(within(section).getByRole("button", { name: /Add dark mode/ })).toHaveTextContent(
        /Working · 2 agents · 1 working/,
      );
      expect(within(section).getByRole("button", { name: /Audit dependencies/ })).toHaveTextContent(
        "Needs you",
      );
      // It delegated nothing itself, but it is not empty: its workers are listed.
      expect(screen.queryByText(/No subagents yet/)).not.toBeInTheDocument();
      // The list names the workers; their subagents are drawn only in Graph.
      expect(screen.queryByRole("group", { name: /Subagents of/ })).not.toBeInTheDocument();

      await user.click(within(section).getByRole("button", { name: /Audit dependencies/ }));

      expect(onOpenWorker).toHaveBeenCalledWith("worker-b");
    });

    it("offers the graph for its workers' subagents even when it delegated nothing itself", () => {
      render(
        <AgentHierarchyPanel entries={[]} onViewChange={vi.fn()} view="list" workers={workers} />,
      );

      expect(screen.getByRole("group", { name: "View" })).toBeInTheDocument();
    });

    it("draws each worker's subagents under it, and a card opens the worker, not a run", async () => {
      const user = userEvent.setup();
      const onOpen = vi.fn();
      const onOpenWorker = vi.fn();
      render(
        <AgentHierarchyPanel
          entries={[]}
          onOpen={onOpen}
          onOpenWorker={onOpenWorker}
          onViewChange={vi.fn()}
          view="graph"
          workers={workers}
        />,
      );

      const graph = screen.getByRole("group", { name: "Agents of Add dark mode" });
      expect(within(graph).getAllByRole("button")).toHaveLength(2);
      expect(graph.querySelectorAll('path[data-kind="after"]')).toHaveLength(1);
      // A worker that handed off nothing has a row and no graph.
      expect(
        screen.queryByRole("group", { name: "Subagents of Audit dependencies" }),
      ).not.toBeInTheDocument();

      await user.click(within(graph).getByRole("button", { name: /Page styles/ }));

      expect(onOpenWorker).toHaveBeenCalledWith("worker-a");
      expect(onOpen).not.toHaveBeenCalled();
    });

    it("says so when the host would not answer for the workers' subagents", () => {
      render(
        <AgentHierarchyPanel
          entries={[]}
          workers={workers.map((worker) => ({ ...worker, runs: [] }))}
          workersNotice="This window cannot read the workers' subagents."
        />,
      );

      expect(
        within(screen.getByRole("region", { name: "Workers" })).getByText(
          "This window cannot read the workers' subagents.",
        ),
      ).toBeVisible();
    });
  });

  it("says where subagents come from on a thread with none", () => {
    render(<AgentHierarchyPanel entries={[]} />);

    // The shared state: one line that says it, one muted line under it.
    const state = screen.getByRole("status");
    expect(state).toHaveClass("surface-empty");
    expect(within(state).getByText("No agents yet")).toHaveClass("oct-row-label");
    expect(
      within(state).getByText("They appear here when the thread hands off part of its work."),
    ).toHaveClass("oct-row-detail");
  });
});
