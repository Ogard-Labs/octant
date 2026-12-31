import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AskStack } from "../ui/base/OctantApprovalCard";
import { approvalReason } from "./approvalReason";
import { ProviderApprovalPrompt } from "./ProviderApprovalPrompt";

describe("provider approval prompt", () => {
  it("offers Allow once and Remember for this Project on an ask that can be remembered", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const onRememberForProject = vi.fn();
    render(
      <ProviderApprovalPrompt
        onAnswer={onAnswer}
        onRememberForProject={onRememberForProject}
        summary="Send dist/notes-app into this thread's disposable desktop?"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Remember for this Project" }));
    expect(onRememberForProject).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Allow once" }));
    expect(onAnswer).toHaveBeenCalledWith("approved");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("names one-call access even when no broader grant is available", () => {
    render(<ProviderApprovalPrompt onAnswer={vi.fn()} summary="Run the build?" />);
    expect(screen.getByRole("button", { name: "Allow once" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remember for this Project" })).toBeNull();
  });

  it("asks a plain question with the thread's reason under it and the command in a well", () => {
    render(
      <ProviderApprovalPrompt
        command="bun test apps/web/src/composer"
        onAnswer={vi.fn()}
        onRememberForProject={vi.fn()}
        reason="This thread asks before it runs commands or changes files."
        summary="Run the composer tests?"
      />,
    );
    const card = screen.getByRole("group", { name: "Provider approval" });
    expect(within(card).getByText("Run the composer tests?")).toBeTruthy();
    expect(
      within(card).getByText("This thread asks before it runs commands or changes files."),
    ).toBeTruthy();
    const well = within(card).getByRole("group", { name: "The call it asks about" });
    // A short command fits its well, so nothing offers to show more of it,
    // while keeping a quiet Copy button for the command.
    expect(well.querySelector("code")?.textContent).toBe("bun test apps/web/src/composer");
    expect(within(well).queryByRole("button", { name: "Show all" })).toBeNull();
    expect(within(well).getByRole("button", { name: "Copy the call it asks about" })).toBeVisible();
    // The command comes before the answers in the document, so a screen reader
    // meets it first; the stylesheet lays the card out in the same order.
    const answers = Array.from(
      card.querySelectorAll<HTMLButtonElement>(".ask-card__answers button"),
    );
    expect(answers.map((button) => button.textContent)).toEqual([
      "Deny",
      "Remember for this Project",
      "Allow once",
    ]);
    expect(well.compareDocumentPosition(answers[0] as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("sets its answers as a dialog does: the quiet way out first, the longer choice next, the one that proceeds last in the accent", () => {
    render(
      <ProviderApprovalPrompt
        onAnswer={vi.fn()}
        onRememberForProject={vi.fn()}
        summary="Run the composer tests?"
      />,
    );
    const answers = within(screen.getByRole("group", { name: "Provider approval" })).getAllByRole(
      "button",
    );
    expect(
      answers.map((button) => [button.textContent, button.getAttribute("data-variant")]),
    ).toEqual([
      ["Deny", "secondary"],
      ["Remember for this Project", "secondary"],
      ["Allow once", "ask"],
    ]);
    // Every answer is a full button, never the compact tag size, and none is
    // in the accent.
    for (const answer of answers) expect(answer).toHaveAttribute("data-size", "default");
  });

  it("folds a command longer than its well behind Show all, and shows it whole on request", async () => {
    const user = userEvent.setup();
    // The well's code is clamped to three lines by the stylesheet; here it
    // reports a box taller than the space it is shown in.
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(120);
    const client = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(54);
    try {
      render(
        <ProviderApprovalPrompt
          command={"bun run test -- apps/web/src/composer ".repeat(12)}
          onAnswer={vi.fn()}
          summary="Run the composer tests?"
        />,
      );
      const well = screen.getByRole("group", { name: "The call it asks about" });
      expect(well).toHaveAttribute("data-open", "false");
      await user.click(within(well).getByRole("button", { name: "Show all" }));
      expect(well).toHaveAttribute("data-open", "true");
      expect(within(well).getByRole("button", { name: "Show less" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
    } finally {
      scroll.mockRestore();
      client.mockRestore();
    }
  });

  it("draws no well when the ask names no call", () => {
    render(
      <ProviderApprovalPrompt
        onAnswer={vi.fn()}
        reason="This thread asks before it runs commands or changes files."
        summary="Let this thread use the iPhone?"
      />,
    );
    expect(screen.queryByRole("group", { name: "The call it asks about" })).toBeNull();
    expect(screen.getByRole("button", { name: "Allow once" })).toBeTruthy();
  });

  it("says why the thread asks in the words of its mode", () => {
    expect(approvalReason("ask-first")).toBe(
      "This thread asks before it runs commands or changes files.",
    );
    expect(approvalReason("accept-edits")).toBe(
      "This thread edits files on its own and asks before some commands.",
    );
    expect(approvalReason("auto")).toBe("This thread's reviewer left this one to you.");
    expect(approvalReason("plan")).toBe("This thread is planning, read-only, so it asks first.");
    expect(approvalReason("full-access")).toBe(
      "This thread runs with Full access, and this one still asks you.",
    );
  });

  it("asks to plan first and says the next turn runs in Plan, read-only", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(
      <ProviderApprovalPrompt
        levelChange={{ to: "plan" }}
        onAnswer={onAnswer}
        summary="Claude asks to plan first."
      />,
    );
    expect(screen.getByRole("group", { name: "Plan first" })).toBeTruthy();
    expect(
      screen.getByText(
        "If you switch, the agent stops here. From your next message it plans and changes nothing.",
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Switch to Plan" }));
    expect(onAnswer).toHaveBeenCalledWith("approved");
  });

  it("shows the plan and the level an approval returns the thread to", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(
      <ProviderApprovalPrompt
        levelChange={{ to: "auto-accept-edits", plan: "1. Read the test.\n2. Fix the race." }}
        onAnswer={onAnswer}
        summary="Claude finished planning."
      />,
    );
    // Drawn as a document, with nothing in it to press; Copy gives its own text.
    const plan = screen.getByRole("region", { name: "Proposed plan" });
    expect(within(plan).getAllByRole("listitem")).toHaveLength(2);
    expect(plan).toHaveAttribute("tabindex", "0");
    expect(within(plan).queryByRole("button")).toBeNull();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await user.click(screen.getByRole("button", { name: "Copy proposed plan" }));
    expect(writeText).toHaveBeenCalledExactlyOnceWith("1. Read the test.\n2. Fix the race.");
    await user.click(screen.getByRole("button", { name: "Keep planning" }));
    expect(onAnswer).toHaveBeenCalledWith("denied");
    expect(screen.getByRole("button", { name: "Approve plan · Accept edits" })).toBeTruthy();
  });

  it("names the level a plan returns to as the Access menu does, Auto where a reviewer stays on", () => {
    const { rerender } = render(
      <ProviderApprovalPrompt
        levelChange={{ to: "approval-gated" }}
        onAnswer={vi.fn()}
        summary="Claude finished planning."
      />,
    );
    expect(screen.getByRole("button", { name: "Approve plan · Ask first" })).toBeVisible();
    for (const levelChange of [
      { to: "approval-gated" as const, reviewed: true },
      { to: "auto" as const },
    ]) {
      rerender(
        <ProviderApprovalPrompt
          levelChange={levelChange}
          onAnswer={vi.fn()}
          summary="Claude finished planning."
        />,
      );
      expect(screen.getByRole("button", { name: "Approve plan · Auto" })).toBeVisible();
      expect(
        screen.getByText(
          "If you approve, planning ends and the agent carries out the plan at Auto.",
        ),
      ).toBeVisible();
    }
  });

  it("says an approved plan waits for the next message where the thread is Strict", () => {
    render(
      <ProviderApprovalPrompt
        levelChange={{ to: "auto", strict: true }}
        onAnswer={vi.fn()}
        summary="Claude finished planning."
      />,
    );
    expect(
      screen.getByText(
        "If you approve, planning ends. The agent carries out the plan at Auto from your next message.",
      ),
    ).toBeVisible();
  });

  it("offers a reason only where the ask says so", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const declineWithReason = vi.fn();
    const { rerender } = render(
      <ProviderApprovalPrompt onAnswer={onAnswer} summary="Run the composer tests?" />,
    );
    // Without one, Deny answers at once and says so by standing bare.
    await user.click(screen.getByRole("button", { name: "Deny" }));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith("denied");
    onAnswer.mockClear();
    rerender(
      <ProviderApprovalPrompt
        declineWithReason={declineWithReason}
        onAnswer={onAnswer}
        summary="Run the composer tests?"
      />,
    );
    // One button denies, reason or not.
    expect(
      screen
        .getAllByRole("button")
        .map((button) => [button.textContent, button.getAttribute("data-ask-answer")]),
    ).toEqual([
      ["Deny…", "way-out"],
      ["Allow once", "proceed"],
    ]);
    await user.click(screen.getByRole("button", { name: "Deny…" }));
    expect(onAnswer).not.toHaveBeenCalled();
    // The field hides the answers that would approve; Deny is the only submit.
    const card = screen.getByRole("group", { name: "Provider approval" });
    expect(
      within(card)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Back", "Deny"]);
    const field = screen.getByLabelText("Reason for the agent (optional)");
    expect(document.activeElement).toBe(field);
    await user.type(field, "  Run only the web tests.  ");
    await user.click(screen.getByRole("button", { name: "Deny" }));
    expect(declineWithReason).toHaveBeenCalledExactlyOnceWith("Run only the web tests.");
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("denies plainly when the reason is empty, and keeps nothing after Back", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const declineWithReason = vi.fn();
    render(
      <ProviderApprovalPrompt
        declineWithReason={declineWithReason}
        onAnswer={onAnswer}
        summary="Run the composer tests?"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Deny…" }));
    await user.type(screen.getByLabelText("Reason for the agent (optional)"), "Not now");
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Allow once" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Deny…" }));
    expect(
      (screen.getByLabelText("Reason for the agent (optional)") as HTMLTextAreaElement).value,
    ).toBe("");
    await user.click(screen.getByRole("button", { name: "Deny" }));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith("denied");
    expect(declineWithReason).not.toHaveBeenCalled();
  });

  it.each([
    {
      ask: { kind: "command", summary: "Run this command?", command: "rm -rf dist" },
      heading: "Deny this command",
      kept: ["Run this command?", "rm -rf dist"],
    },
    {
      // What makes this call special stands only in the question, not in the well.
      ask: {
        kind: "command",
        summary: "Bash outside the sandbox · git push origin main",
        command: "git push origin main",
      },
      heading: "Deny this command",
      kept: ["Bash outside the sandbox · git push origin main", "git push origin main"],
    },
    {
      // The question already said the whole call, so no well repeats it.
      ask: { kind: "command", summary: "Bash · ls" },
      heading: "Deny this command",
      kept: ["Bash · ls"],
    },
    {
      ask: { kind: "edit", summary: "Edit this file?", command: "docs/notes.md" },
      heading: "Deny this request",
      kept: ["Edit this file?", "docs/notes.md"],
    },
    {
      ask: { summary: "Read the shared brief?" },
      heading: "Deny this request",
      kept: ["Read the shared brief?"],
    },
  ] as const)("says $heading and keeps “$ask.summary” in view", async (step) => {
    const user = userEvent.setup();
    render(
      <ProviderApprovalPrompt
        {...step.ask}
        declineWithReason={vi.fn()}
        onAnswer={vi.fn()}
        reason="This thread asks first."
      />,
    );
    const card = screen.getByRole("group", { name: "Provider approval" });
    const heading = () => card.querySelector(".ask-card__title")?.textContent;
    expect(heading()).toBe(step.ask.summary);
    await user.click(screen.getByRole("button", { name: "Deny…" }));
    expect(heading()).toBe(step.heading);
    for (const words of step.kept) expect(within(card).getByText(words)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(heading()).toBe(step.ask.summary);
    expect(within(card).getByText("This thread asks first.")).toBeVisible();
  });

  it("names what was asked, not the declining step, on the line it folds to", async () => {
    const user = userEvent.setup();
    render(
      <AskStack>
        <ProviderApprovalPrompt
          command="rm -rf dist"
          declineWithReason={vi.fn()}
          kind="command"
          onAnswer={vi.fn()}
          summary="Bash · rm -rf dist"
        />
      </AskStack>,
    );
    await user.click(screen.getByRole("button", { name: "Deny…" }));
    await user.type(screen.getByLabelText("Reason for the agent (optional)"), "Keep it");
    await user.click(screen.getByRole("button", { name: "Fold this request" }));
    const line = screen.getByRole("button", {
      name: "Permission. Bash · rm -rf dist. Waiting for you",
    });
    expect(line).toHaveTextContent("Bash · rm -rf dist");
    expect(line).not.toHaveTextContent("Deny this command");
    await user.click(line);
    expect(screen.getByLabelText("Reason for the agent (optional)")).toHaveValue("Keep it");
  });

  it("adds a line on Enter and never answers", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const declineWithReason = vi.fn();
    const outside = vi.fn();
    render(
      <div onKeyDown={outside}>
        <ProviderApprovalPrompt
          declineWithReason={declineWithReason}
          onAnswer={onAnswer}
          summary="Run the composer tests?"
        />
      </div>,
    );
    await user.click(screen.getByRole("button", { name: "Deny…" }));
    const field = screen.getByLabelText("Reason for the agent (optional)") as HTMLTextAreaElement;
    await user.type(field, "First{Enter}Second{Shift>}{Enter}{/Shift}Third");
    expect(field.value).toBe("First\nSecond\nThird");
    expect(onAnswer).not.toHaveBeenCalled();
    expect(declineWithReason).not.toHaveBeenCalled();
    // No key in the field reaches the composer's or the window's shortcuts.
    expect(outside).not.toHaveBeenCalled();
  });

  it("offers Allow for this session only where the ask says so", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const onAllowForSession = vi.fn();
    const { rerender } = render(
      <ProviderApprovalPrompt onAnswer={onAnswer} summary="Run the composer tests?" />,
    );
    expect(screen.queryByRole("button", { name: "Allow for this session" })).toBeNull();
    rerender(
      <ProviderApprovalPrompt
        onAllowForSession={onAllowForSession}
        onAnswer={onAnswer}
        summary="Run the composer tests?"
      />,
    );
    const answers = within(screen.getByRole("group", { name: "Provider approval" })).getAllByRole(
      "button",
    );
    expect(
      answers.map((button) => [button.textContent, button.getAttribute("data-ask-answer")]),
    ).toEqual([
      ["Deny", "way-out"],
      ["Allow for this session", "quiet"],
      ["Allow once", "proceed"],
    ]);
    await user.click(screen.getByRole("button", { name: "Allow once" }));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith("approved");
    await user.click(screen.getByRole("button", { name: "Allow for this session" }));
    expect(onAllowForSession).toHaveBeenCalledOnce();
  });

  it("keeps a session-only answer secondary and never substitutes a one-call grant", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const onAllowForSession = vi.fn();
    render(
      <ProviderApprovalPrompt
        onAllowForSession={onAllowForSession}
        onAnswer={onAnswer}
        sessionOnly
        summary="Edit the file?"
      />,
    );
    const answers = within(screen.getByRole("group", { name: "Provider approval" })).getAllByRole(
      "button",
    );
    expect(
      answers.map((button) => [button.textContent, button.getAttribute("data-ask-answer")]),
    ).toEqual([
      ["Deny", "way-out"],
      ["Allow for this session", "quiet"],
    ]);
    expect(screen.getByRole("button", { name: "Allow for this session" })).toHaveAttribute(
      "data-variant",
      "secondary",
    );
    await user.tab();
    expect(answers[0]).toHaveFocus();
    await user.tab();
    expect(answers[1]).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onAllowForSession).not.toHaveBeenCalled();
    await user.keyboard(" ");
    expect(onAllowForSession).toHaveBeenCalledOnce();
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("offers Request changes on an exit-plan card with feedback, and omits it when entering Plan", async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    const declineWithReason = vi.fn();
    const { rerender } = render(
      <ProviderApprovalPrompt
        declineWithReason={declineWithReason}
        levelChange={{ to: "plan" }}
        onAnswer={onAnswer}
        summary="Agent asks to plan first."
      />,
    );
    expect(screen.queryByRole("button", { name: "Request changes" })).toBeNull();

    rerender(
      <ProviderApprovalPrompt
        declineWithReason={declineWithReason}
        levelChange={{
          to: "auto-accept-edits",
          plan: "Roll out plan\n\n1. Read the files.\n2. Update tests.",
        }}
        onAnswer={onAnswer}
        summary="Approve plan: Roll out plan"
      />,
    );
    const card = screen.getByRole("group", { name: "Approve the plan" });
    expect(
      within(card)
        .getAllByRole("button")
        .filter((button) => button.hasAttribute("data-ask-answer"))
        .map((button) => [button.textContent, button.getAttribute("data-ask-answer")]),
    ).toEqual([
      ["Keep planning", "way-out"],
      ["Request changes", "quiet"],
      ["Approve plan · Accept edits", "proceed"],
    ]);

    await user.click(screen.getByRole("button", { name: "Request changes" }));
    expect(screen.getByLabelText("Proposed plan")).toHaveTextContent("Read the files.");
    // The same two answers as in the Deny step: Back is the way out.
    expect(screen.getByRole("button", { name: "Back" })).toHaveAttribute(
      "data-ask-answer",
      "way-out",
    );
    expect(screen.getByRole("button", { name: "Request changes" })).toHaveAttribute(
      "data-ask-answer",
      "quiet",
    );
    const field = screen.getByLabelText("What should change in the plan");
    expect(document.activeElement).toBe(field);
    await user.type(field, "  Cover error rollback too.  ");
    await user.click(screen.getByRole("button", { name: "Request changes" }));
    expect(declineWithReason).toHaveBeenCalledExactlyOnceWith("Cover error rollback too.");
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "an ordinary request",
      props: { summary: "Run the composer tests?" },
      denies: ["Deny…", "Deny"],
      opener: "Deny…",
      field: "Reason for the agent (optional)",
    },
    {
      name: "a plan",
      props: {
        summary: "Approve plan: Roll out plan",
        levelChange: { to: "auto-accept-edits", plan: "1. Read the files." },
      },
      denies: ["Keep planning"],
      opener: "Request changes",
      field: "What should change in the plan",
    },
  ] as const)(
    "goes back on $name to the button that opened the field, and no key answers on the way",
    async (step) => {
      const user = userEvent.setup();
      const onAnswer = vi.fn();
      const declineWithReason = vi.fn();
      const keepsAnswer = vi.fn();
      render(
        <ProviderApprovalPrompt
          {...step.props}
          declineWithReason={declineWithReason}
          onAllowForSession={keepsAnswer}
          onAnswer={onAnswer}
          onRememberForProject={keepsAnswer}
        />,
      );
      const opener = () => screen.getByRole("button", { name: step.opener });
      // The card takes no focus by itself.
      expect(document.body).toHaveFocus();
      opener().focus();
      await user.keyboard("{Enter}");
      expect(screen.getByLabelText(step.field)).toHaveFocus();

      // Enter held down on Back closes the field once.
      screen.getByRole("button", { name: "Back" }).focus();
      await user.keyboard("{Enter>4/}");
      expect(screen.queryByLabelText(step.field)).toBeNull();
      expect(opener()).toHaveFocus();

      // Pressed twice, it opens the field again; Space goes back the same way.
      await user.keyboard("{Enter}");
      expect(screen.getByLabelText(step.field)).toHaveFocus();
      screen.getByRole("button", { name: "Back" }).focus();
      await user.keyboard("[Space]");
      expect(opener()).toHaveFocus();

      // A double click on Back or on the opener ends on whichever answer has
      // moved in under it, in a wide card or a narrow one, and answers nothing.
      for (const answer of screen.getAllByRole("button")) fireEvent.click(answer, { detail: 2 });
      expect(screen.queryByLabelText(step.field)).toBeNull();
      await user.click(opener());
      expect(screen.getByLabelText(step.field)).toHaveFocus();
      for (const answer of screen.getAllByRole("button")) fireEvent.click(answer, { detail: 2 });
      expect(screen.getByLabelText(step.field)).toBeInTheDocument();
      expect(onAnswer).not.toHaveBeenCalled();
      expect(declineWithReason).not.toHaveBeenCalled();
      expect(keepsAnswer).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Back" }));
      for (const name of step.denies) fireEvent.click(screen.getByRole("button", { name }));
      expect(onAnswer).toHaveBeenCalledExactlyOnceWith("denied");
    },
  );
});
