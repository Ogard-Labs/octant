import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { decodeUtcTimestamp } from "@octant/contracts";
import { decodeThreadPendingRequest, decodeWaitingAsk } from "@octant/contracts/pending-requests";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { workflowQuestionFixture } from "../automation/workflows/workflowTestFixtures";
import {
  codeApproval,
  codeQuestion,
  pendingIds,
  workChildApproval,
} from "../palette/pendingRequests.test-fixtures";
import { DecisionsView, plainPassage } from "./DecisionsView";
import { decision, decisionsFixture, suggestion } from "./decisions.test-fixtures";

function setup(overrides?: Parameters<typeof decisionsFixture>[0]) {
  const fixture = decisionsFixture(overrides);
  const { shared } = fixture.decisions;
  if (shared?.read.status !== "ready") throw new Error("Expected a shared Decisions read.");
  const { requests } = shared.read;
  const code = fixture.decisions.answerClients.checkoutThreadClient;
  const putEvidence = vi.spyOn(code, "putEvidence");
  const execute = vi.spyOn(code, "executeOperation");
  const client = {
    list: vi.fn(),
    listDecisions: vi.fn(async () => ({ requests, truncated: false })),
    resolveDecision: vi.fn(async () => true),
    defer: vi.fn(async () => true),
  };
  const refresh = vi.fn();
  const props = {
    ...fixture,
    threadId: pendingIds.checkoutThread,
    onOpenSource: vi.fn(),
    decisions: {
      ...fixture.decisions,
      shared: { ...shared, refresh },
      answerClients: { ...fixture.decisions.answerClients, pendingRequestClient: client },
      pendingRequestClient: client,
      onOpenThread: vi.fn(),
      onOpenAsk: vi.fn(),
    },
  };
  return { props, user: userEvent.setup(), putEvidence, execute, client, refresh };
}

describe("Decisions", () => {
  it("offers four real choices alongside a separate free-text answer and keeps both drafts", async () => {
    const request = decodeThreadPendingRequest({
      ...decision,
      options: [
        { label: "Open a PR", recommended: true },
        { label: "Open a draft", recommended: false },
        { label: "Push only", recommended: false },
        { label: "Keep it local", recommended: false },
      ],
    });
    const { props, user, execute, putEvidence, client } = setup({ requests: [request] });
    render(<DecisionsView {...props} threadId={pendingIds.checkoutThread} />);
    const field = screen.getByRole("textbox", { name: "Your own answer" });
    const reply = screen.getByRole("button", { name: "Reply" });
    await user.type(field, "  ");
    expect(reply).toBeDisabled();
    await user.type(field, "Run 4 checks{Enter}and show me the results.");
    expect(execute).not.toHaveBeenCalled();
    await user.keyboard("{Escape}4");
    const last = screen.getByRole("button", { name: "Keep it local", pressed: true });
    expect(reply).toHaveFocus();
    const note = screen.getByRole("textbox", { name: "Note sent with your choice" });
    expect(note).toHaveValue("");
    await user.type(note, "Do not push");
    await user.click(last);
    expect(field).toHaveValue("  Run 4 checks\nand show me the results.");
    await user.click(last);
    expect(note).toHaveValue("Do not push");
    await user.click(last);
    await user.click(field);
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    expect(putEvidence).toHaveBeenCalledWith(
      pendingIds.checkoutThread,
      "Run 4 checks\nand show me the results.",
    );
    expect(client.resolveDecision).toHaveBeenCalledWith({
      key: decision.deferralKey,
      threadId: decision.threadId,
      outcome: "answered",
    });
  });

  it("keeps the sent state when saving the resolution fails and allows closing without resending", async () => {
    const { props, user, execute, client } = setup({ requests: [decision], suggestions: [] });
    client.resolveDecision.mockResolvedValueOnce(false);
    render(<DecisionsView {...props} />);
    await user.type(screen.getByRole("textbox"), "Ask me tomorrow.");
    await user.click(screen.getByRole("button", { name: "Reply" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Reply sent.");
    expect(screen.queryByRole("button", { name: "Reply" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Mark answered" }));
    expect(client.resolveDecision).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("protects unsent text and discards only the chosen decision after confirmation", async () => {
    const { props, user, client, execute } = setup({ requests: [decision], suggestions: [] });
    render(<DecisionsView {...props} />);
    const field = screen.getByRole("textbox");
    await user.type(field, "Use a different branch");
    await user.click(screen.getByRole("button", { name: "Snooze decision" }));
    await user.click(await screen.findByRole("menuitem", { name: "In 1 hour" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(client.defer).not.toHaveBeenCalled();
    expect(field).toHaveValue("Use a different branch");
    await user.click(screen.getByRole("button", { name: "Discard" }));
    const confirm = await screen.findByRole("dialog", { name: "Discard this decision?" });
    expect(client.resolveDecision).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole("button", { name: "Discard decision" }));
    expect(client.resolveDecision).toHaveBeenCalledWith({
      key: decision.deferralKey,
      threadId: decision.threadId,
      outcome: "dismissed",
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("summarizes the recommendation and follows the draft without selecting or replying", async () => {
    const { props, user, execute } = setup({ requests: [decision] });
    render(<DecisionsView {...props} threadId={pendingIds.checkoutThread} />);
    const toggle = screen.getByRole("button", { name: "Summary", expanded: false });
    const choice = screen.getByRole("button", { name: /Open it.*Recommended/, pressed: false });
    const other = screen.getByRole("button", { name: "Wait for review" });
    expect(screen.queryByText("Review can start today.")).not.toBeInTheDocument();
    await user.click(toggle);
    const summary = screen.getByLabelText("Decision summary");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-controls", summary.id);
    expect(within(summary).getByText("Open it")).toBeInTheDocument();
    expect(within(summary).getByText(/All parser tests pass/)).toBeInTheDocument();
    expect(within(summary).getByText("Review can start today.")).toBeInTheDocument();
    expect(choice).toHaveAccessibleDescription("Review can start today.");
    expect(summary).toHaveTextContent("If chosenReview can start today.");
    expect(summary).toHaveTextContent("Next stepPick an option, then press Reply.");
    expect(screen.getByRole("button", { name: "Reply" })).toBeDisabled();
    expect(within(other).getByText("Keep the change local for now.")).toBeInTheDocument();
    await user.click(other);
    expect(within(summary).getByText("Open it")).toBeInTheDocument();
    expect(within(summary).getByText("Wait for review")).toBeInTheDocument();
    expect(within(summary).getByText("Keep the change local for now.")).toBeInTheDocument();
    expect(other).toHaveAccessibleDescription("Keep the change local for now.");
    expect(within(choice).getByText("Review can start today.")).toBeInTheDocument();
    await user.click(toggle);
    expect(summary).not.toBeInTheDocument();
    expect(other).toHaveAttribute("aria-pressed", "true");
    expect(execute).not.toHaveBeenCalled();
  });

  it("writes the name of every action on the card's foot, however narrow the panel", () => {
    const { props } = setup({ requests: [decision], suggestions: [] });
    render(<DecisionsView {...props} threadId={pendingIds.checkoutThread} />);
    for (const name of ["Summary", "View original", "Discard"]) {
      expect(screen.getByRole("button", { name })).toHaveTextContent(name);
    }
    expect(screen.getByRole("button", { name: "Snooze decision" })).toHaveTextContent("Snooze");
    const styles = readFileSync(resolve(process.cwd(), "src/decisions/decisions.css"), "utf8");
    const hidden = [...styles.matchAll(/([^{}]+)\{[^{}]*display:\s*none;[^{}]*\}/g)].map(
      (rule) => rule[1]?.trim() ?? "",
    );
    // Only the icon beside a name gives way.
    expect(hidden.length).toBeGreaterThan(0);
    for (const selector of hidden) expect(selector).toMatch(/> svg$/);
  });

  it("starts the question, its choices' numbers and the foot on one edge, 8px apart", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/decisions/decisions.css"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\s+/g, " ");
    const kinds =
      '.decisions-view__card .pending-request:is([data-kind="decision"], [data-kind="question"])[data-confirm-choice]';
    const rule = (selector: string) => {
      const at = styles.indexOf(`${selector} {`);
      return at < 0 ? "" : styles.slice(at, styles.indexOf("}", at));
    };
    expect(rule(kinds)).toContain("gap: var(--oct-space-2);");
    // A choice's own padding and edge are what it reaches out by, on both sides.
    const choice = rule(`${kinds} .pending-request__choice`);
    expect(choice).toContain("--decision-choice-reach: calc(var(--oct-space-1) + 1px);");
    expect(choice).toContain("padding: var(--oct-space-1);");
    expect(choice).toContain("margin-inline: calc(-1 * var(--decision-choice-reach));");
    expect(choice).toContain("width: calc(100% + 2 * var(--decision-choice-reach));");
    // A small button keeps 8px and its edge before its word.
    expect(
      rule(
        ".decisions-view__card :is(.pending-request__rule, .decision-reply) + :is(button, .pending-request__defer)",
      ),
    ).toContain("margin-inline-start: calc(-1 * (var(--oct-space-2) + 1px));");
    // The list of choices keeps 2px between its rows, which counts towards the 8px.
    expect(rule(".decisions-view__card :is(.pending-request__rule, .decision-reply)")).toContain(
      "margin-block: calc(var(--oct-space-2) - 2px);",
    );
  });

  it("does not promise an option's outcome for a custom reply or invent a missing step", async () => {
    const request = decodeThreadPendingRequest({
      ...decision,
      options: [
        { label: "Open it", recommended: true, detail: "Review can start today." },
        { label: "Wait", recommended: false },
      ],
    });
    const { props, user, execute } = setup({ requests: [request] });
    render(<DecisionsView {...props} threadId={pendingIds.checkoutThread} />);
    await user.click(screen.getByRole("button", { name: "Summary" }));
    const summary = screen.getByLabelText("Decision summary");
    await user.type(screen.getByRole("textbox"), "Ask Alex first.");
    expect(summary).toHaveTextContent("Choose Reply to send your own answer.");
    expect(summary).not.toHaveTextContent("Review can start today.");
    await user.click(screen.getByRole("button", { name: "Wait" }));
    expect(summary).toHaveTextContent("Choose Reply to send your selection.");
    expect(summary).not.toHaveTextContent("Review can start today.");
    expect(execute).not.toHaveBeenCalled();
  });

  it("a digit focuses Reply for explicit confirmation and leaves note typing alone", async () => {
    const { props, user, execute, putEvidence } = setup({ requests: [decision] });
    render(<DecisionsView {...props} />);
    const choice = screen.getByRole("button", { name: "Wait for review" });
    const reply = screen.getByRole("button", { name: "Reply" });
    choice.focus();
    await user.keyboard("{Control>}1{/Control}9");
    expect(reply).toBeDisabled();
    await user.keyboard("12");
    expect(choice).toHaveAttribute("aria-pressed", "true");
    expect(reply).toHaveFocus();
    await user.click(screen.getByRole("textbox", { name: "Note sent with your choice" }));
    await user.keyboard("1{Enter}more test");
    expect(screen.getByRole("textbox")).toHaveValue("1\nmore test");
    expect(choice).toHaveAttribute("aria-pressed", "true");
    expect(putEvidence).not.toHaveBeenCalled();
    await user.keyboard("{Escape}2");
    expect(reply).toHaveFocus();
    expect(execute).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    expect(putEvidence).toHaveBeenCalledWith(
      pendingIds.checkoutThread,
      "Wait for review\n\n1\nmore test",
    );
  });

  it("defers a decision directly from a preset without sending the draft", async () => {
    const { props, user, client, execute } = setup({ requests: [decision] });
    render(<DecisionsView {...props} />);
    await user.click(screen.getByRole("button", { name: /Open it.*Recommended/ }));
    await user.click(screen.getByRole("button", { name: "Snooze decision" }));
    await user.click(await screen.findByRole("menuitem", { name: "In 1 hour" }));
    expect(client.defer).toHaveBeenCalledWith({
      key: decision.deferralKey,
      until: expect.any(String),
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("keeps the shortcut on the focused card and never uses Enter for permission", async () => {
    const { props, user, execute } = setup({
      requests: [codeApproval(), codeQuestion(), decision],
    });
    render(<DecisionsView {...props} />);
    const branch = screen.getByRole("button", { name: "main" });
    branch.focus();
    await user.keyboard("2");
    expect(screen.getByRole("button", { name: "release", pressed: true })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Wait for review", pressed: false }),
    ).toBeInTheDocument();
    const approve = screen.getByRole("button", { name: "Allow once" });
    approve.focus();
    await user.keyboard("1{Enter}");
    expect(approve).toHaveFocus();
    expect(execute).not.toHaveBeenCalled();
  });

  it("keeps a separate choice and source for each turn in a thread, sending only on Reply", async () => {
    const earlier = decodeThreadPendingRequest({
      ...decision,
      historical: true,
      deferralKey: "d".repeat(64),
      requestedAt: "2026-10-06T08:00:00.000Z",
      text: "Should I open an issue?",
      answer: {
        threadId: pendingIds.checkoutThread,
        checkoutId: pendingIds.checkout,
        operationId: pendingIds.attempt,
      },
    });
    const { props, user, execute, putEvidence, client } = setup({ requests: [decision, earlier] });
    render(<DecisionsView {...props} />);
    const [first, second] = screen.getAllByRole("group", {
      name: "Fix the parser asks you to decide",
    });
    if (!first || !second) throw new Error("Expected both decisions.");
    expect(within(first).getByText(earlier.text)).toBeInTheDocument();
    expect(within(first).getByText("Earlier turn")).toBeInTheDocument();
    await user.click(within(first).getByRole("button", { name: "View original" }));
    expect(props.onOpenSource).toHaveBeenCalledWith(earlier);
    await user.click(within(first).getByRole("button", { name: /Open it.*Recommended/ }));
    expect(within(second).getByRole("button", { name: "Reply" })).toBeDisabled();
    expect(putEvidence).not.toHaveBeenCalled();
    await user.click(within(first).getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    expect(client.listDecisions).toHaveBeenCalledWith(earlier.threadId);
    expect(putEvidence).toHaveBeenCalledWith(
      pendingIds.checkoutThread,
      expect.stringContaining(earlier.text),
    );
    expect(putEvidence).toHaveBeenCalledWith(
      pendingIds.checkoutThread,
      expect.stringContaining("Open it"),
    );
    expect(client.resolveDecision).toHaveBeenCalledWith({
      key: earlier.deferralKey,
      outcome: "answered",
      threadId: earlier.threadId,
    });
    expect(client.list).not.toHaveBeenCalled();
  });

  it("does not send a current choice after a newer turn or a deferral in another window", async () => {
    const { props, user, execute, putEvidence, client, refresh } = setup({ requests: [decision] });
    render(<DecisionsView {...props} />);
    await user.click(screen.getByRole("button", { name: /Open it.*Recommended/ }));
    for (const change of [{ historical: true }, { deferredUntil: "2026-10-06T12:00:00.000Z" }]) {
      client.listDecisions.mockResolvedValueOnce({
        requests: [decodeThreadPendingRequest({ ...decision, ...change })],
        truncated: false,
      });
      refresh.mockClear();
      await user.click(screen.getByRole("button", { name: "Reply" }));
      await waitFor(() => expect(refresh).toHaveBeenCalled());
      expect(putEvidence).not.toHaveBeenCalled();
      expect(execute).not.toHaveBeenCalled();
      expect(client.resolveDecision).not.toHaveBeenCalled();
    }
  });

  it("shows requests from agents and host services and keeps thread-only answers in the thread", async () => {
    const ask = decodeWaitingAsk({
      kind: "routine-proposal",
      askId: pendingIds.approval,
      threadId: pendingIds.folderThread,
      mode: "work",
      threadTitle: "Report schedule",
      requestedAt: suggestion.requestedAt,
      text: "Run the report every Friday?",
    });
    const { props, user } = setup({
      asks: [ask],
      workflowQuestions: [workflowQuestionFixture()],
    });
    const { rerender } = render(<DecisionsView {...props} threadId={pendingIds.folderThread} />);
    const open = within(screen.getByRole("region", { name: "Open" }));
    expect(open.queryByText(/triage asks/)).not.toBeInTheDocument();
    expect(
      open.getByRole("group", { name: "Quarterly report has an agent waiting for you" }),
    ).toBeVisible();
    expect(open.getByText(ask.text)).toBeInTheDocument();
    expect(open.queryByRole("button", { name: "Allow once" })).not.toBeInTheDocument();
    await user.click(open.getByRole("button", { name: "Review request" }));
    expect(props.onOpenSource).toHaveBeenCalledWith(workChildApproval());
    await user.click(open.getByRole("button", { name: "Open thread" }));
    expect(props.decisions.onOpenAsk).toHaveBeenCalledWith(ask);
    const later = within(screen.getByRole("region", { name: "Later" }));
    expect(later.getByText("Which chart should lead the summary?")).toBeInTheDocument();
    expect(later.queryByRole("button", { name: "Reply" })).not.toBeInTheDocument();

    rerender(<DecisionsView {...props} threadId={pendingIds.checkoutThread} />);
    expect(screen.getByText(decision.text)).toBeInTheDocument();
    expect(screen.getByText(suggestion.text)).toBeInTheDocument();
    expect(screen.queryByText(ask.text)).not.toBeInTheDocument();
    expect(screen.queryByText(/triage asks/)).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Later" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review request" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back to workspace" })).not.toBeInTheDocument();
  });

  it("keeps inferred questions separate and never answers or approves one", async () => {
    const { props, client, user, refresh, execute } = setup();
    render(<DecisionsView {...props} />);
    const suggested = within(screen.getByRole("region", { name: "Suggested" }));
    expect(suggested.getByText(suggestion.text)).toBeInTheDocument();
    expect(suggested.getByText("Two saved examples still use that format.")).toBeInTheDocument();
    expect(suggested.queryByText(suggestion.excerpt)).not.toBeInTheDocument();
    expect(suggested.queryByRole("button", { name: /Reply|Allow|Deny/ })).not.toBeInTheDocument();
    // The panel stands beside that thread, so the card neither names nor opens it.
    expect(suggested.queryByRole("button", { name: suggestion.threadTitle })).toBeNull();
    await user.click(suggested.getByRole("button", { name: "View original" }));
    expect(props.onOpenSource).toHaveBeenCalledWith(suggestion);
    expect(suggested.queryByRole("textbox")).not.toBeInTheDocument();
    await user.click(suggested.getByRole("button", { name: "Discard" }));
    const confirm = await screen.findByRole("dialog", { name: "Discard this suggestion?" });
    await user.click(within(confirm).getByRole("button", { name: "Discard suggestion" }));
    expect(client.resolveDecision).toHaveBeenCalledWith({
      key: suggestion.deferralKey,
      threadId: suggestion.threadId,
      outcome: "dismissed",
    });
    expect(execute).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("puts Snooze and Answer for a set of questions side by side, in one row", () => {
    const request = decodeThreadPendingRequest({
      ...codeQuestion(),
      deferralKey: decision.deferralKey,
      options: [],
      questionnaire: {
        allowComment: false,
        questions: [
          {
            id: "q0",
            prompt: "Which layout?",
            selection: "single",
            options: [{ id: "o0", label: "Grid" }],
          },
        ],
      },
    });
    const { props } = setup({ requests: [request], suggestions: [] });
    render(<DecisionsView {...props} />);
    const answer = screen.getByRole("button", { name: "Answer…" });
    expect(answer.parentElement).toContainElement(screen.getByRole("button", { name: /^Snooze/ }));
  });

  it("draws a suggestion's words without the marks its Markdown was written with", () => {
    const marked = {
      ...suggestion,
      text: "Set the timer to **3 minutes** in `timer.ts`?",
      excerpt:
        "- **snake_case_name** stays 2 * 3 * 4.\n\nSet the timer to **3 minutes** in `timer.ts`?",
    };
    const { props } = setup({ requests: [], suggestions: [marked] });
    render(<DecisionsView {...props} />);
    const suggested = within(screen.getByRole("region", { name: "Suggested" }));
    expect(
      suggested.getByRole("heading", { name: "Set the timer to 3 minutes in timer.ts?" }),
    ).toBeVisible();
    expect(suggested.getByText("snake_case_name stays 2 * 3 * 4.")).toBeVisible();
  });

  it("can defer a suggestion and bring it back without changing the thread", async () => {
    const { props, user, client, execute } = setup({ requests: [] });
    const { rerender } = render(<DecisionsView {...props} />);
    await user.click(screen.getByRole("button", { name: "Snooze suggestion" }));
    await user.click(await screen.findByRole("menuitem", { name: "In 1 hour" }));
    const target = { key: suggestion.deferralKey, threadId: suggestion.threadId };
    expect(client.defer).toHaveBeenCalledWith({ ...target, until: expect.any(String) });
    const deferredUntil = decodeUtcTimestamp("2026-10-06T09:00:00.000Z");
    const next = setup({ requests: [], suggestions: [{ ...suggestion, deferredUntil }] });
    rerender(<DecisionsView {...next.props} />);
    expect(screen.queryByRole("region", { name: "Suggested" })).not.toBeInTheDocument();
    const later = within(screen.getByRole("region", { name: "Later" }));
    await user.click(later.getByRole("button", { name: "Bring back now" }));
    expect(next.client.defer).toHaveBeenCalledWith({ ...target, until: null });
    expect(execute).not.toHaveBeenCalled();
    expect(next.execute).not.toHaveBeenCalled();
  });

  it("only closes structured decisions and reports a refused change", async () => {
    const { props, client, user, execute } = setup({
      requests: [codeQuestion(), decision],
      suggestions: [],
    });
    client.resolveDecision.mockResolvedValueOnce(false);
    render(<DecisionsView {...props} />);
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Mark superseded" }));
    expect(client.resolveDecision).toHaveBeenCalledWith({
      key: decision.deferralKey,
      threadId: decision.threadId,
      outcome: "superseded",
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("This item changed");
    expect(execute).not.toHaveBeenCalled();
  });

  it("keeps what the thread asked and was answered under the open cards, eight at first", async () => {
    const { props, user } = setup({ requests: [], suggestions: [] });
    const answers = Array.from({ length: 9 }, (_, index) => ({
      id: String(index),
      asked: `Question ${String(index)}`,
      answer: `Answer ${String(index)}`,
      answeredAt: suggestion.requestedAt,
    }));
    render(<DecisionsView {...props} answers={answers} />);
    expect(screen.getByText("Nothing waits for you")).toBeVisible();
    const answered = within(screen.getByRole("region", { name: "Answered" }));
    expect(answered.getAllByRole("listitem")).toHaveLength(8);
    await user.click(answered.getByRole("button", { name: "Show 1 more" }));
    expect(answered.getAllByRole("listitem")).toHaveLength(9);
    expect(answered.getByText("Answer 8")).toBeVisible();
  });

  it("distinguishes an unavailable or partial read from a quiet thread", async () => {
    const { props, refresh, user } = setup({ unavailable: true });
    const { rerender } = render(<DecisionsView {...props} threadId={pendingIds.checkoutThread} />);
    expect(screen.queryByText(decision.text)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    rerender(
      <DecisionsView
        {...decisionsFixture({ truncated: true })}
        threadId={pendingIds.checkoutThread}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("More decisions are waiting");
    rerender(<DecisionsView {...decisionsFixture()} threadId={pendingIds.folderlessThread} />);
    expect(screen.getByText("Nothing waits for you")).toBeInTheDocument();
  });
});

describe("a passage quoted from a reply", () => {
  it("reads without the marks its formatting was written with", () => {
    expect(plainPassage("Drop the second run, and it takes about **3 minutes**.")).toBe(
      "Drop the second run, and it takes about 3 minutes.",
    );
    expect(plainPassage("Run `bun test` in [the guide](https://example.com/a) *now*")).toBe(
      "Run bun test in the guide now",
    );
    expect(plainPassage("2 * 3 * 4 and snake_case__name")).toBe("2 * 3 * 4 and snake_case__name");
  });
});
