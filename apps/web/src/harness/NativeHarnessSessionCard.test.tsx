import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { NativeHarnessSessionView } from "@octant/contracts";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { NativeHarnessSessionCard } from "./NativeHarnessSessionCard";

const threadId = "00000000-0000-4000-8000-000000000020";
const suggestionId = "00000000-0000-4000-8000-000000000041";

function view(): NativeHarnessSessionView {
  return {
    session: {
      id: "00000000-0000-4000-8000-000000000010",
      threadId,
      mode: "code",
      leadSlotId: "default",
      lead: {
        hostId: "00000000-0000-4000-8000-0000000000aa",
        providerInstanceId: "00000000-0000-4000-8000-000000000001",
        modelId: "frontier-large",
      },
      status: "idle",
      turnsRun: 3,
      cutovers: 1,
      startedAt: "2026-09-05T12:00:00.000Z",
      updatedAt: "2026-09-05T12:05:00.000Z",
      version: 4,
    },
    routes: [
      {
        kind: "failure-fallback",
        job: "researcher",
        slotId: "task",
        candidate: {
          hostId: "00000000-0000-4000-8000-0000000000aa",
          providerInstanceId: "00000000-0000-4000-8000-000000000002",
          modelId: "spare",
        },
        from: {
          hostId: "00000000-0000-4000-8000-0000000000aa",
          providerInstanceId: "00000000-0000-4000-8000-000000000003",
          modelId: "small",
        },
        reason: "rate-limited",
        cooldownUntil: "2026-09-05T12:06:00.000Z",
        decidedAt: "2026-09-05T12:05:00.000Z",
        rejected: [],
      },
    ],
    turns: [],
    reductions: [],
    interventions: [],
    followUps: {
      turnId: "00000000-0000-4000-8000-000000000031",
      suggestions: [
        {
          id: suggestionId,
          title: "Add tests",
          prompt: "Write tests for the parser.",
          target: "new-thread",
        },
      ],
    },
    activatedFollowUpIds: [],
    questions: [],
  } as never;
}

describe("NativeHarnessSessionCard", () => {
  it("shows the session's tokens, cache, speed, first-token time, and cost worded like the composer line", async () => {
    const base = view();
    const measured = {
      ...base,
      session: {
        ...base.session,
        lead: { ...base.session.lead, modelId: "Model $54.32" },
        usage: {
          inputTokens: 48_000,
          outputTokens: 3_100,
          cacheReadInputTokens: 44_160,
          costUsd: 8.27,
        },
        metrics: {
          turns: 3,
          measuredTurns: 2,
          precision: "approximate",
          decodeOutputTokens: 820,
          decodeMs: 20_000,
          toolMs: 3_000,
          timeToFirstTokenTotalMs: 1_800,
        },
      },
    } as NativeHarnessSessionView;
    const client = {
      session: vi.fn(async () => measured),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(),
    };
    const card = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <NativeHarnessSessionCard client={client} threadId={threadId} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(card(false));

    const usage = await screen.findByTestId("native-harness-stats");
    // The session's own token sums give way to the thread's one figure.
    expect(usage).not.toHaveTextContent("48K");
    expect(usage).not.toHaveTextContent("3.1K");
    expect(usage).toHaveTextContent("92% from cache");
    expect(usage).toHaveTextContent("~41 tok/s");
    expect(usage).toHaveTextContent("0.9 s first token");
    expect(usage).toHaveTextContent("$8.27");
    expect(screen.getByTitle("Model $54.32")).toBeVisible();
    rerender(card(true));
    expect(usage).not.toHaveTextContent("$");
    expect(document.body.innerHTML).not.toContain("54.32");
    expect(usage).toHaveTextContent("92% from cache");
    rerender(card(false));
    expect(usage).toHaveTextContent("$8.27");
    expect(client.session).toHaveBeenCalledTimes(1);
  });

  it("says once, in plain words, that jobs ran on the thread's own model", async () => {
    const base = view();
    const inherited = {
      kind: "inherited-parent",
      job: "implementer",
      candidate: base.session.lead,
      decidedAt: "2026-09-05T12:05:00.000Z",
      rejected: [],
    };
    const client = {
      session: vi.fn(async () => ({ ...base, routes: [inherited, inherited] }) as never),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(),
    };
    render(<NativeHarnessSessionCard client={client} threadId={threadId} />);
    expect(await screen.findAllByText(/this thread's model/)).toHaveLength(1);
    expect(screen.getByText("Implementer: this thread's model · 2 times")).toBeVisible();
  });

  it("shows no usage row for a session whose provider reported nothing", async () => {
    const client = {
      session: vi.fn(async () => view()),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(),
    };
    render(<NativeHarnessSessionCard client={client} threadId={threadId} />);
    await waitFor(() => expect(screen.getByText("Frontier Large")).toBeVisible());

    expect(screen.queryByTestId("native-harness-stats")).not.toBeInTheDocument();
  });

  it("names the lead model by its name rather than its id, beside a fallback routing decision", async () => {
    const client = {
      session: vi.fn(async () => view()),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(),
    };
    render(<NativeHarnessSessionCard client={client} threadId={threadId} />);
    await waitFor(() => expect(screen.getByText("Frontier Large")).toBeVisible());
    expect(screen.getByText(/fell back to spare after rate-limited/)).toBeVisible();
  });

  it("shows the lead's task list with each item's progress", async () => {
    const client = {
      session: vi.fn(async () => ({
        ...view(),
        tasks: [
          { title: "Read the spec", status: "done" },
          { title: "Write the fix", status: "in-progress" },
          { title: "Run the checks", status: "pending" },
        ] as const,
      })),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(),
    };
    render(<NativeHarnessSessionCard client={client} threadId={threadId} />);
    const tasks = await screen.findByRole("list", { name: "Lead tasks" });
    expect(
      within(tasks)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Read the specDone", "Write the fixIn progress", "Run the checksTo do"]);
  });

  it("names a restart's recovery and says why a resume was refused", async () => {
    const recovering = view();
    const held = {
      ...recovering,
      session: {
        ...recovering.session,
        status: "recovery-required" as const,
        detail: "Octant restarted while a turn was running. Check what it did, then resume.",
      },
    };
    const client = {
      session: vi.fn(async () => held),
      command: vi.fn(async () => ({
        kind: "native-harness-session-refused" as const,
        reason: "not-ready" as const,
        message: "Not ready to resume: The thread's checkout is no longer available.",
      })),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(),
    };
    render(<NativeHarnessSessionCard client={client} threadId={threadId} />);
    await waitFor(() => expect(screen.getByText("Needs a check after restart")).toBeVisible());

    await userEvent.setup().click(screen.getByRole("button", { name: "Resume" }));

    expect(client.command).toHaveBeenCalledWith(
      threadId,
      expect.objectContaining({ kind: "resume-native-harness-session" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Not ready to resume: The thread's checkout is no longer available.",
    );
  });

  it("shows the lead's pending question and sends the picked option as the answer", async () => {
    const question = {
      id: "00000000-0000-4000-8000-000000000051",
      prompt: "Which database?",
      options: ["sqlite", "postgres"],
      status: "pending",
      askedAt: "2026-09-05T12:06:00.000Z",
    };
    const client = {
      session: vi.fn(async () => ({ ...view(), questions: [question] })),
      command: vi.fn(),
      answerQuestion: vi.fn(async () => ({
        kind: "question-answered",
        question: { ...question, status: "answered", answer: "sqlite" },
      })),
    };
    render(<NativeHarnessSessionCard client={client as never} threadId={threadId} />);
    await waitFor(() => expect(screen.getByText("Which database?")).toBeVisible());
    await userEvent.click(screen.getByRole("button", { name: "sqlite" }));
    await waitFor(() =>
      expect(client.answerQuestion).toHaveBeenCalledWith(threadId, {
        questionId: question.id,
        answer: "sqlite",
      }),
    );
  });

  it("hides prices in child attribution while keeping the question and approval intact", async () => {
    const source = {
      runId: "00000000-0000-4000-8000-000000000062",
      providerInstanceId: "00000000-0000-4000-8000-000000000063",
      providerName: "Plan $42.50",
      modelId: "Model $54.32",
    };
    const pending = { source, status: "pending", askedAt: "2026-09-05T12:06:00.000Z" };
    const client = {
      session: vi.fn(async () => ({
        ...view(),
        questions: [
          {
            ...pending,
            id: "00000000-0000-4000-8000-000000000051",
            prompt: "Which database?",
            options: [],
          },
        ],
        approvals: [
          {
            ...pending,
            id: "00000000-0000-4000-8000-000000000061",
            toolName: "provider-action",
            summary: "Run the focused tests",
            approvalClass: "child-provider-action",
          },
        ],
      })),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(),
    };
    const card = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <NativeHarnessSessionCard
          client={client as never}
          refreshIntervalMs={60_000}
          threadId={threadId}
        />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(card(false));
    expect(await screen.findAllByText(/Plan \$42\.50.*Model \$54\.32/)).toHaveLength(2);
    // The question and approval start a quicker refresh, which reads once more at once.
    await waitFor(() => expect(client.session).toHaveBeenCalledTimes(2));
    const reads = client.session.mock.calls.length;
    rerender(card(true));
    expect(document.body.innerHTML).not.toMatch(/42\.50|54\.32/);
    expect(screen.getByText("Which database?")).toBeVisible();
    expect(screen.getByRole("button", { name: "Allow once" })).toBeVisible();
    expect(client.session).toHaveBeenCalledTimes(reads);
    expect(client.decideApproval).not.toHaveBeenCalled();
  });

  it("attributes a child approval and offers a decision for only that request", async () => {
    const approval = {
      id: "00000000-0000-4000-8000-000000000061",
      toolName: "provider-action",
      summary: "Run the focused tests",
      approvalClass: "child-provider-action",
      status: "pending",
      askedAt: "2026-09-05T12:06:00.000Z",
      source: {
        runId: "00000000-0000-4000-8000-000000000062",
        providerInstanceId: "00000000-0000-4000-8000-000000000063",
        providerName: "Codex",
        modelId: "gpt-5",
      },
    };
    const client = {
      session: vi.fn(async () => ({ ...view(), approvals: [approval] })),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(async () => ({
        kind: "approval-decided",
        approval: { ...approval, status: "approved", settledAt: "2026-09-05T12:06:05.000Z" },
      })),
    };
    render(<NativeHarnessSessionCard client={client as never} threadId={threadId} />);
    await waitFor(() => expect(screen.getByText(/Codex.*gpt-5/)).toBeVisible());
    expect(screen.queryByRole("button", { name: "Allow for this session" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Allow once" }));
    expect(client.decideApproval).toHaveBeenCalledWith(threadId, {
      approvalId: approval.id,
      decision: "approve",
    });
  });

  it("offers an agent with no one-call allow only a session answer, and keeps a refusal on its card", async () => {
    const approval = {
      id: "00000000-0000-4000-8000-000000000061",
      toolName: "provider-action",
      summary: "edit: src/app.ts",
      approvalClass: "child-provider-action",
      status: "pending",
      askedAt: "2026-09-05T12:06:00.000Z",
      source: {
        runId: "00000000-0000-4000-8000-000000000062",
        providerInstanceId: "00000000-0000-4000-8000-000000000063",
        providerName: "Google Antigravity",
        modelId: "large",
      },
    };
    const client = {
      session: vi.fn(async () => ({
        ...view(),
        approvals: [approval],
        approvalAnswers: [{ approvalId: approval.id, session: "only" }],
      })),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(async () => ({
        kind: "approval-refused",
        approvalId: approval.id,
        reason: "not-authorized",
        message: "Deny it to go on.",
      })),
    };
    render(<NativeHarnessSessionCard client={client as never} threadId={threadId} />);
    const card = await screen.findByRole("group", { name: "Approval requested" });
    expect(within(card).queryByRole("button", { name: "Allow once" })).toBeNull();
    const reads = client.session.mock.calls.length;
    await userEvent.click(within(card).getByRole("button", { name: "Allow for this session" }));
    expect(client.decideApproval).toHaveBeenCalledWith(threadId, {
      approvalId: approval.id,
      decision: "approve-always",
    });
    await waitFor(() => expect(client.session.mock.calls.length).toBeGreaterThan(reads));
    expect(await within(card).findByRole("alert")).toHaveTextContent("Deny it to go on.");
  });

  it("shows a gated tool call and sends the person's decision", async () => {
    const approval = {
      id: "00000000-0000-4000-8000-000000000061",
      toolName: "bash",
      summary: "bash: bun run test",
      approvalClass: "shell-commands",
      status: "pending",
      askedAt: "2026-09-05T12:06:00.000Z",
    };
    const client = {
      session: vi.fn(async () => ({ ...view(), approvals: [approval] })),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(async () => ({
        kind: "approval-decided",
        approval: { ...approval, status: "approved", settledAt: "2026-09-05T12:06:05.000Z" },
      })),
    };
    render(<NativeHarnessSessionCard client={client as never} threadId={threadId} />);
    await waitFor(() => expect(screen.getByText("bun run test")).toBeVisible());
    await userEvent.click(screen.getByRole("button", { name: "Allow for this session" }));
    await waitFor(() =>
      expect(client.decideApproval).toHaveBeenCalledWith(threadId, {
        approvalId: approval.id,
        decision: "approve-always",
      }),
    );
  });

  it("offers only Resume for the lead's approval a restart left behind, never Allow once or Deny", async () => {
    const approval = {
      id: "00000000-0000-4000-8000-000000000067",
      toolName: "bash",
      summary: "bash: bun run test",
      approvalClass: "shell-commands",
      status: "pending",
      askedAt: "2026-09-05T12:06:00.000Z",
    };
    const recovering = {
      ...view(),
      session: {
        ...view().session,
        status: "recovery-required",
        detail: "Octant restarted while the lead was waiting for an answer.",
      },
      approvals: [approval],
    };
    const client = {
      session: vi.fn(async () => recovering),
      command: vi.fn(async () => ({
        kind: "native-harness-session",
        session: recovering.session,
      })),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(),
    };
    render(<NativeHarnessSessionCard client={client as never} threadId={threadId} />);
    const lost = await screen.findByRole("group", { name: "Approval was waiting at restart" });
    expect(within(lost).queryByRole("button", { name: "Allow once" })).toBeNull();
    expect(within(lost).queryByRole("button", { name: "Deny" })).toBeNull();
    await userEvent.click(within(lost).getByRole("button", { name: "Resume" }));
    await waitFor(() =>
      expect(client.command).toHaveBeenCalledWith(
        threadId,
        expect.objectContaining({ kind: "resume-native-harness-session" }),
      ),
    );
    expect(client.decideApproval).not.toHaveBeenCalled();
  });

  it("offers no session-wide choice for a call on a thread that took in outside content", async () => {
    const approval = {
      id: "00000000-0000-4000-8000-000000000064",
      toolName: "web-fetch",
      summary: "web-fetch: https://example.com/?k=1",
      approvalClass: "network-access",
      singleUse: true,
      status: "pending",
      askedAt: "2026-09-05T12:06:00.000Z",
    };
    const client = {
      session: vi.fn(async () => ({ ...view(), approvals: [approval] })),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(),
    };
    render(<NativeHarnessSessionCard client={client as never} threadId={threadId} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Allow once" })).toBeVisible());
    expect(screen.queryByRole("button", { name: "Allow for this session" })).toBeNull();
  });

  it("says the thread took in outside content and names what it read", async () => {
    const approval = {
      id: "00000000-0000-4000-8000-000000000065",
      toolName: "bash",
      summary: "bash: git push",
      approvalClass: "shell-commands",
      singleUse: true,
      outsideContent: {
        sources: [
          {
            sourceLabel: "web-fetch",
            ingestionCount: 2,
            lastIngestedAt: "2026-09-05T12:05:00.000Z",
          },
          { sourceLabel: "github-issue", ingestionCount: 1 },
        ],
        sourceCount: 3,
      },
      status: "pending",
      askedAt: "2026-09-05T12:06:00.000Z",
    };
    const client = {
      session: vi.fn(async () => ({ ...view(), approvals: [approval] })),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(),
    };
    render(<NativeHarnessSessionCard client={client as never} threadId={threadId} />);
    const prompt = await screen.findByRole("group", { name: "Approval requested" });
    expect(prompt).toHaveTextContent("This thread took in outside content");
    const sources = within(prompt).getByRole("list", {
      name: "Outside content that marked this thread",
    });
    expect(
      within(sources)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual([expect.stringContaining("Web pages"), expect.stringContaining("A GitHub issue")]);
    expect(within(sources).getAllByRole("listitem")[0]).toHaveTextContent("Read 2 times");
    expect(prompt).toHaveTextContent("and 1 more source");
  });

  it("names no outside content on an ordinary approval", async () => {
    const approval = {
      id: "00000000-0000-4000-8000-000000000066",
      toolName: "bash",
      summary: "bash: bun test",
      approvalClass: "shell-commands",
      status: "pending",
      askedAt: "2026-09-05T12:06:00.000Z",
    };
    const client = {
      session: vi.fn(async () => ({ ...view(), approvals: [approval] })),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(),
    };
    render(<NativeHarnessSessionCard client={client as never} threadId={threadId} />);
    const prompt = await screen.findByRole("group", { name: "Approval requested" });
    expect(prompt).not.toHaveTextContent("outside content");
  });

  it("lists the hosts a marked thread's command may reach and sends only the ones left ticked", async () => {
    const approval = {
      id: "00000000-0000-4000-8000-000000000065",
      toolName: "bash",
      summary: "bash: npm install",
      approvalClass: "shell-commands",
      singleUse: true,
      commandHosts: [
        { host: "registry.npmjs.org", port: 443, from: "thread-rule", preselected: true },
        { host: "mirror.example.com", port: 8080, from: "project-rule", preselected: true },
        { host: "cdn.example.com", port: 443, from: "proposal", preselected: false },
      ],
      status: "pending",
      askedAt: "2026-09-05T12:06:00.000Z",
    };
    const client = {
      session: vi.fn(async () => ({ ...view(), approvals: [approval] })),
      command: vi.fn(),
      answerQuestion: vi.fn(),
      decideApproval: vi.fn(async () => ({
        kind: "approval-decided",
        approval: { ...approval, status: "approved", settledAt: "2026-09-05T12:06:05.000Z" },
      })),
    };
    render(<NativeHarnessSessionCard client={client as never} threadId={threadId} />);
    const list = await screen.findByRole("list", { name: "Hosts this command may reach" });
    const boxes = within(list).getAllByRole("checkbox");
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([true, true, false]);
    expect(within(list).getByText("mirror.example.com:8080")).toBeVisible();
    expect(within(list).getByText("Refused earlier")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Allow for this session" })).toBeNull();

    await userEvent.click(boxes[1]!);
    await userEvent.click(boxes[2]!);
    await userEvent.click(screen.getByRole("button", { name: "Allow once" }));

    await waitFor(() =>
      expect(client.decideApproval).toHaveBeenCalledWith(threadId, {
        approvalId: approval.id,
        decision: "approve",
        commandHosts: [
          { host: "registry.npmjs.org", port: 443 },
          { host: "cdn.example.com", port: 443 },
        ],
      }),
    );
  });
});
