import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { NativeHarnessSessionView } from "@octant/contracts";
import { ThreadHarnessAsks } from "./ThreadHarnessAsks";
import {
  ThreadHarnessSession,
  useThreadRestartOwner,
  type ThreadRestartOwner,
} from "./ThreadHarnessCards";
import { ThreadHarnessCards } from "./ThreadHarnessCards.test-support";

const threadId = "00000000-0000-4000-8000-000000000020";
const approval = {
  id: "00000000-0000-4000-8000-000000000061",
  toolName: "bash",
  summary: "bash: bun run test",
  approvalClass: "shell-commands",
  status: "pending",
  askedAt: "2026-10-16T12:06:00.000Z",
};
const childApproval = {
  ...approval,
  id: "00000000-0000-4000-8000-000000000062",
  approvalClass: "child-provider-action",
  source: {
    runId: "00000000-0000-4000-8000-000000000090",
    providerInstanceId: "00000000-0000-4000-8000-000000000001",
    modelId: "worker-model",
  },
};

function view(
  overrides: {
    readonly approvals?: ReadonlyArray<unknown>;
    readonly status?: "idle" | "running" | "recovery-required";
  } = {},
): NativeHarnessSessionView {
  const status = overrides.status ?? "running";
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
      status,
      ...(status === "recovery-required"
        ? { detail: "Octant restarted while the lead was waiting for an answer." }
        : {}),
      turnsRun: 1,
      cutovers: 0,
      startedAt: "2026-10-16T12:00:00.000Z",
      updatedAt: "2026-10-16T12:05:00.000Z",
      version: 4,
    },
    routes: [],
    turns: [],
    reductions: [],
    interventions: [],
    activatedFollowUpIds: [],
    questions: [],
    approvals: overrides.approvals ?? [approval],
  } as never;
}

function clientFor(read: () => Promise<NativeHarnessSessionView | null>) {
  return {
    session: vi.fn(read),
    command: vi.fn(),
    decideApproval: vi.fn(async () => ({
      kind: "approval-decided",
      approval: { ...approval, status: "approved", settledAt: "2026-10-16T12:06:05.000Z" },
    })),
  };
}

/** The pane's own part, which knows who owns the turn a restart cut off. */
function OwnedBy({ owner }: { readonly owner: ThreadRestartOwner | undefined }) {
  useThreadRestartOwner(owner, owner?.status ?? "none");
  return null;
}

describe("the agent's approval card in a thread", () => {
  it("shows the agent's own pending approval and sends the person's decision", async () => {
    const user = userEvent.setup();
    const client = clientFor(async () => view());
    render(<ThreadHarnessCards client={client as never} threadId={threadId} />);

    const card = await screen.findByRole("group", { name: "Approval requested" });
    expect(within(card).getByText("bun run test")).toBeVisible();
    await user.click(within(card).getByRole("button", { name: "Allow once" }));
    await waitFor(() =>
      expect(client.decideApproval).toHaveBeenCalledExactlyOnceWith(threadId, {
        approvalId: approval.id,
        decision: "approve",
      }),
    );
  });

  it("holds a call its summary cut whole in the well, and copies all of it", async () => {
    const user = userEvent.setup();
    const command = `bun run test ${"--project web ".repeat(30)}&& git push`;
    const whole = `bash: ${command}`;
    const client = clientFor(async () =>
      view({
        approvals: [{ ...approval, summary: whole.slice(0, 240).trim(), detail: whole }],
      }),
    );
    render(<ThreadHarnessCards client={client as never} threadId={threadId} />);

    const card = await screen.findByRole("group", { name: "Approval requested" });
    const well = within(card).getByRole("group", { name: "The call it asks about" });
    expect(within(well).getByText(command)).toBeVisible();
    // Once, not cut in the well and whole again under it.
    expect(within(card).getAllByText(/^bun run test/)).toHaveLength(1);
    await user.click(within(well).getByRole("button", { name: /Copy/ }));
    expect(await navigator.clipboard.readText()).toBe(command);
  });

  it("shows the call in a well, and sets Deny first and Allow once last in the accent", async () => {
    const client = clientFor(async () => view());
    render(<ThreadHarnessCards client={client as never} threadId={threadId} />);

    const card = await screen.findByRole("group", { name: "Approval requested" });
    // One mark says it waits for the person; the kind is on the card, in words for a screen reader.
    expect(card).toHaveAttribute("data-ask-kind", "permission");
    expect(card.querySelector(".ask-card__glyph")).toHaveAttribute("aria-hidden", "true");
    expect(card.querySelector(".ask-card__kind")).toHaveTextContent("Permission");
    expect(within(card).getByRole("group", { name: "The call it asks about" })).toHaveTextContent(
      "bun run test",
    );
    expect(
      Array.from(card.querySelectorAll<HTMLButtonElement>(".ask-card__answers button")).map(
        (button) => [button.textContent, button.dataset.variant],
      ),
    ).toEqual([
      ["Deny", "secondary"],
      ["Allow for this session", "secondary"],
      ["Allow once", "ask"],
    ]);
  });

  it("sends a denial and the hosts ticked for a marked thread's command", async () => {
    const user = userEvent.setup();
    const listed = {
      ...approval,
      singleUse: true,
      commandHosts: [
        { host: "api.example.com", port: 443, from: "thread-rule", preselected: true },
        { host: "cdn.example.com", port: 443, from: "project-rule", preselected: false },
      ],
    };
    const client = clientFor(async () => view({ approvals: [listed] }));
    render(<ThreadHarnessCards client={client as never} threadId={threadId} />);

    const card = await screen.findByRole("group", { name: "Approval requested" });
    expect(within(card).queryByRole("button", { name: "Allow for this session" })).toBeNull();
    await user.click(within(card).getByRole("checkbox", { name: /cdn\.example\.com/ }));
    await user.click(within(card).getByRole("button", { name: "Allow once" }));
    await waitFor(() =>
      expect(client.decideApproval).toHaveBeenCalledWith(threadId, {
        approvalId: approval.id,
        decision: "approve",
        commandHosts: [
          { host: "api.example.com", port: 443 },
          { host: "cdn.example.com", port: 443 },
        ],
      }),
    );
  });

  it("says why Octant Shield handed the call to the person", async () => {
    const escalated = {
      ...approval,
      shield: {
        reviewer: "octant-shield",
        verdict: "ask",
        stage: "deny-rule",
        rule: "persistence",
        reason: "The command makes something start again later on its own, so the person decides.",
        latencyMs: 1,
        decidedAt: "2026-10-16T12:06:00.000Z",
      },
    };
    const client = clientFor(async () => view({ approvals: [escalated] }));
    render(<ThreadHarnessCards client={client as never} threadId={threadId} />);
    const card = await screen.findByRole("group", { name: "Approval requested" });
    expect(
      within(card).getByText(
        "Octant Shield asks you: The command makes something start again later on its own, so the person decides.",
      ),
    ).toBeVisible();
  });

  it("says nothing for a subagent's approval, which the Agents tab answers", async () => {
    const client = clientFor(async () => view({ approvals: [childApproval] }));
    render(<ThreadHarnessCards client={client as never} threadId={threadId} />);
    await waitFor(() => expect(client.session).toHaveBeenCalled());
    expect(screen.queryByRole("group", { name: "Approval requested" })).toBeNull();
  });

  it("says nothing for a thread with no session or an approval already decided", async () => {
    const none = clientFor(async () => null);
    const { unmount } = render(<ThreadHarnessCards client={none as never} threadId={threadId} />);
    await waitFor(() => expect(none.session).toHaveBeenCalled());
    expect(screen.queryByRole("group", { name: "Approval requested" })).toBeNull();
    unmount();

    const settled = clientFor(async () =>
      view({
        approvals: [{ ...approval, status: "approved", settledAt: "2026-10-16T12:07:00.000Z" }],
      }),
    );
    render(<ThreadHarnessCards client={settled as never} threadId={threadId} />);
    await waitFor(() => expect(settled.session).toHaveBeenCalled());
    expect(screen.queryByRole("group", { name: "Approval requested" })).toBeNull();
  });

  it("goes away when another surface answers it", async () => {
    let pending = true;
    const client = clientFor(async () =>
      view({
        approvals: pending
          ? [approval]
          : [{ ...approval, status: "denied", settledAt: "2026-10-16T12:07:00.000Z" }],
      }),
    );
    render(
      <ThreadHarnessCards client={client as never} refreshIntervalMs={20} threadId={threadId} />,
    );
    await screen.findByRole("group", { name: "Approval requested" });
    pending = false;
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Approval requested" })).toBeNull(),
    );
  });

  it("waits for a fresh read before it shows the approval again once a move's hold lifts", async () => {
    let answer: (view: NativeHarnessSessionView) => void = () => undefined;
    let reads = 0;
    const client = clientFor(async () => {
      reads += 1;
      if (reads === 1) return view();
      return new Promise<NativeHarnessSessionView>((resolve) => {
        answer = resolve;
      });
    });
    const pane = (held: boolean) => (
      <ThreadHarnessSession client={client as never} threadId={threadId}>
        {held ? null : <ThreadHarnessAsks />}
      </ThreadHarnessSession>
    );
    const { rerender } = render(pane(false));
    await screen.findByRole("group", { name: "Approval requested" });
    // A move holds the thread; another window settles the approval meanwhile.
    rerender(pane(true));
    rerender(pane(false));
    await waitFor(() => expect(client.session).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("group", { name: "Approval requested" })).toBeNull();
    await act(async () =>
      answer(
        view({
          approvals: [{ ...approval, status: "denied", settledAt: "2026-10-16T12:07:00.000Z" }],
        }),
      ),
    );
    expect(screen.queryByRole("group", { name: "Approval requested" })).toBeNull();
  });

  it("shows the host's refusal and keeps the card when the decision is refused", async () => {
    const user = userEvent.setup();
    const client = clientFor(async () => view());
    client.decideApproval.mockResolvedValueOnce({
      kind: "approval-refused",
      approvalId: approval.id,
      reason: "already-settled",
      message: "That approval was already decided.",
    } as never);
    render(<ThreadHarnessCards client={client as never} threadId={threadId} />);
    await user.click(await screen.findByRole("button", { name: "Allow once" }));
    expect(await screen.findByText("That approval was already decided.")).toBeVisible();
  });

  it("reads once for a thread that is not waiting and polls only while a hint or an approval says it is", async () => {
    const client = clientFor(async () => null);
    const { rerender } = render(
      <ThreadHarnessCards
        client={client as never}
        refreshIntervalMs={20}
        threadId={threadId}
        waiting={false}
      />,
    );
    await waitFor(() => expect(client.session).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(client.session).toHaveBeenCalledTimes(1);

    rerender(
      <ThreadHarnessCards
        client={client as never}
        refreshIntervalMs={20}
        threadId={threadId}
        waiting
      />,
    );
    await waitFor(() => expect(client.session.mock.calls.length).toBeGreaterThan(2));
  });

  describe("after a host restart", () => {
    it("offers a continuation even when the interrupted turn had no pending approval", async () => {
      const user = userEvent.setup();
      const client = clientFor(async () => view({ status: "recovery-required", approvals: [] }));
      client.command.mockResolvedValue({ kind: "native-harness-session", session: view().session });
      render(<ThreadHarnessCards client={client as never} threadId={threadId} />);
      expect(await screen.findByText(/Review any changes before continuing/)).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Resume" }));
      expect(client.command).toHaveBeenCalledWith(threadId, {
        kind: "resume-native-harness-session",
        sessionId: "00000000-0000-4000-8000-000000000010",
        expectedVersion: 4,
        continueInterrupted: true,
      });
    });

    it("says the call did not run and offers only Resume, never Allow once or Deny", async () => {
      const user = userEvent.setup();
      const client = clientFor(async () => view({ status: "recovery-required" }));
      client.command.mockResolvedValue({
        kind: "native-harness-session",
        session: view().session,
      });
      render(<ThreadHarnessCards client={client as never} threadId={threadId} />);

      const card = await screen.findByRole("group", { name: "Approval was waiting at restart" });
      expect(card).toHaveTextContent("Octant restarted while this was waiting, so it did not run.");
      expect(within(card).getByText("bun run test")).toBeVisible();
      expect(within(card).queryByRole("button", { name: "Allow once" })).toBeNull();
      expect(within(card).queryByRole("button", { name: "Deny" })).toBeNull();
      await user.click(within(card).getByRole("button", { name: "Resume" }));
      await waitFor(() =>
        expect(client.command).toHaveBeenCalledExactlyOnceWith(threadId, {
          kind: "resume-native-harness-session",
          sessionId: "00000000-0000-4000-8000-000000000010",
          expectedVersion: 4,
          continueInterrupted: true,
        }),
      );
      expect(client.decideApproval).not.toHaveBeenCalled();
    });

    it("offers no Resume beside a workflow run that owns the turn, nor while the host is asked", async () => {
      const client = clientFor(async () => view({ status: "recovery-required", approvals: [] }));
      const pane = (owner: ThreadRestartOwner | undefined) => (
        <ThreadHarnessCards client={client as never} threadId={threadId}>
          <OwnedBy owner={owner} />
        </ThreadHarnessCards>
      );
      const { rerender } = render(pane(undefined));
      expect(await screen.findByRole("button", { name: "Resume" })).toBeVisible();
      rerender(pane({ status: "pending" }));
      expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
      rerender(pane({ status: "owned", onOpenRun: vi.fn() }));
      expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
      expect(screen.queryByText(/Review any changes before continuing/)).toBeNull();
      rerender(pane(undefined));
      expect(await screen.findByRole("button", { name: "Resume" })).toBeVisible();
    });

    it("sends a workflow turn's lost approval to its run, with words that agree", async () => {
      const user = userEvent.setup();
      const onOpenRun = vi.fn();
      const client = clientFor(async () => view({ status: "recovery-required" }));
      render(
        <ThreadHarnessCards client={client as never} threadId={threadId}>
          <OwnedBy owner={{ status: "owned", onOpenRun }} />
        </ThreadHarnessCards>,
      );
      const card = await screen.findByRole("group", { name: "Approval was waiting at restart" });
      expect(card).toHaveTextContent("Continue the turn from its workflow run");
      expect(card).not.toHaveTextContent("Resume");
      await user.click(within(card).getByRole("button", { name: "Open run" }));
      expect(onOpenRun).toHaveBeenCalledOnce();
      expect(client.command).not.toHaveBeenCalled();
    });

    it("shows what stands in the way when the resume is refused", async () => {
      const user = userEvent.setup();
      const client = clientFor(async () => view({ status: "recovery-required" }));
      client.command.mockResolvedValue({
        kind: "native-harness-session-refused",
        reason: "not-ready",
        message: "Not ready to resume: The thread's folder is gone.",
      });
      render(<ThreadHarnessCards client={client as never} threadId={threadId} />);
      await user.click(await screen.findByRole("button", { name: "Resume" }));
      expect(await screen.findByText(/The thread's folder is gone\./)).toBeVisible();
    });
  });
});
