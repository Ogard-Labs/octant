import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  ACCESSIBLE_SUMMARY_LIMIT,
  TOOL_SUMMARY_PREVIEW_LIMIT,
  TurnActivityRows,
} from "./TurnActivityRows";
import { NO_TURN_ACTIVITY, type TurnActivity } from "./turnActivity";
import { ThreadSubagentsContext } from "../agents/threadSubagents";
import type { ChildRunStatusController } from "../agents/useChildRunStatus";
import { buildChildRunStatusSummary } from "../agents/buildChildRunStatusSummary";
import { observedChildFixture } from "../agents/agentActivityFixtures";
import { MarkdownLinkActionsContext } from "../markdown/markdownLinkActions";
import type { ReplyDetailLevel } from "@octant/contracts/shell";
import type { ReactNode } from "react";
import { ReplyDetailContext } from "./replyDetail";
import { RevealHiddenStepsContext } from "./revealHiddenSteps";
import { RoutineOpenContext } from "./RoutineReceiptCard";
import { ToolStepSettingsContext } from "./toolStepSettings";

const mixed: TurnActivity = {
  reasoning: "Check the failing suite first.",
  rows: [
    {
      kind: "tool",
      id: "call-1",
      toolName: "Bash",
      state: "completed",
      summary: "exit 0",
    },
    {
      kind: "tool",
      id: "call-2",
      toolName: "Read",
      state: "failed",
      summary: "Path is outside the checkout.",
    },
    { kind: "task", id: "task-1", state: "running", summary: "Rewrite the pane" },
  ],
};

function disclosure(name: string): HTMLDetailsElement {
  const summary = screen.getByRole("button", { name });
  const details = summary.closest("details");
  if (!(details instanceof HTMLDetailsElement)) {
    throw new Error(`No disclosure named ${name}`);
  }
  return details;
}

it.each(["low", "high"] as const)(
  "keeps what the person answered in sight and out of the tool calls at %s reply detail",
  (level) => {
    render(
      <ReplyDetailContext value={level}>
        <TurnActivityRows
          activity={{
            reasoning: "",
            rows: [
              { kind: "tool", id: "call-1", toolName: "Grep", state: "completed", summary: "Note" },
              {
                kind: "tool",
                id: "your-answer:ask-1",
                toolName: "your-answer",
                state: "completed",
                summary: "Keep the old name?\tYes, until 3.0\nWhere to rename:\tCode, Docs",
              },
            ],
          }}
          running={false}
          settled
        />
      </ReplyDetailContext>,
    );
    const answers = within(screen.getByRole("list", { name: "Your answers" }));
    expect(answers.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Keep the old name? Yes, until 3.0",
      "Where to rename: Code, Docs",
    ]);
    expect(answers.getByText("Yes, until 3.0")).toBeVisible();
    expect(screen.queryByText(/other tool/)).not.toBeInTheDocument();
  },
);

it("keeps what the turn's calls sent to other threads in sight when its steps are folded", async () => {
  render(
    <ReplyDetailContext value="low">
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [
            {
              kind: "tool",
              id: "send-1",
              toolName: "octant_threads",
              state: "completed",
              summary: "Sent",
              sentMessages: [
                {
                  threadId: "22222222-2222-4222-8222-222222222222",
                  state: "refused",
                  reason: "That thread is archived.",
                },
              ],
            },
          ],
        }}
        running={false}
      />
    </ReplyDetailContext>,
  );
  const line = await screen.findByRole("button", {
    name: "Not sent to another thread. Refused. That thread is archived.",
  });
  expect(line).toBeVisible();
  expect(line.closest("details")).toBeNull();
});

describe("Octant Shield decisions among the tool rows", () => {
  const review = (verdict: "allow" | "ask" | "deny") => ({
    kind: "review" as const,
    id: `review-${verdict}`,
    summary: "bash: git push origin HEAD",
    decision: {
      reviewer: "octant-shield" as const,
      verdict,
      stage: verdict === "allow" ? ("fast-allow" as const) : ("model" as const),
      ...(verdict === "allow" ? { rule: "read-only-git" } : {}),
      reason: `Shield's reason to ${verdict}.`,
      ...(verdict === "allow"
        ? {}
        : { model: { providerInstanceId: "p" as never, modelId: "small-model" as never } }),
      latencyMs: 42,
      decidedAt: "2026-10-31T00:00:00.000Z" as never,
    },
  });

  it("names Shield, the verdict, the call, the reason, and who decided", () => {
    render(
      <TurnActivityRows
        activity={{ reasoning: "", rows: [review("allow"), review("deny"), review("ask")] }}
        running
      />,
    );
    const notes = screen.getAllByRole("note");
    expect(notes.map((note) => note.getAttribute("data-verdict"))).toEqual([
      "allow",
      "deny",
      "ask",
    ]);
    expect(notes[0]).toHaveTextContent("Octant Shield allowed");
    expect(notes[0]).toHaveTextContent("read-only-git · 42 ms");
    expect(notes[1]).toHaveTextContent("Octant Shield denied");
    expect(notes[1]).toHaveTextContent("small-model · 42 ms");
    expect(notes[2]).toHaveAccessibleName(
      "Octant Shield asked you: bash: git push origin HEAD. Shield's reason to ask.",
    );
    // Shield's decisions are not counted as tool calls or folded as running work.
    expect(screen.queryByRole("button", { name: /bash/ })).toBeNull();
  });
});

describe("The provider's own reviewer among the tool rows", () => {
  const providerReview = (verdict: "allow" | "deny") => ({
    kind: "review" as const,
    id: `provider-${verdict}`,
    summary: "git status",
    decision: {
      reviewer: "provider" as const,
      verdict,
      riskLevel: "low" as const,
      reason: "Reads the working tree.",
      decidedAt: "2026-10-31T00:00:00.000Z" as never,
    },
  });

  it("shows the provider as the approver, with the call it covered, never as Shield", () => {
    render(
      <TurnActivityRows
        activity={{ reasoning: "", rows: [providerReview("allow"), providerReview("deny")] }}
        running
      />,
    );
    const notes = screen.getAllByRole("note");
    expect(notes[0]).toHaveTextContent("Approved by the provider's review");
    expect(notes[0]).toHaveTextContent("git status");
    expect(notes[0]).toHaveTextContent("low risk");
    expect(notes[0]).toHaveAccessibleName(
      "Approved by the provider's review: git status. Reads the working tree.",
    );
    expect(notes[1]).toHaveTextContent("Denied by the provider's review");
    expect(notes.every((note) => !/Shield/.test(note.textContent ?? ""))).toBe(true);
  });
});

describe("TurnActivityRows", () => {
  it("reveals reasoning-only history with one disclosure instead of nested Thinking rows", async () => {
    render(
      <TurnActivityRows
        activity={{ reasoning: "Check the two sources.", rows: [] }}
        running={false}
        settled
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Thinking" }));
    expect(screen.getByText("Check the two sources.")).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Thinking" })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Thinking" }));
    expect(screen.getByText("Check the two sources.")).not.toBeVisible();
  });

  it("stops presenting unfinished tools as running after the turn settles", () => {
    render(
      <TurnActivityRows
        activity={{
          rows: [{ kind: "tool", id: "open", toolName: "Browser", state: "running" }],
          reasoning: "",
        }}
        running={false}
        settled
      />,
    );
    expect(screen.queryByRole("button", { name: "Browser, running" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Browser, unfinished" })).toBeInTheDocument();
  });

  it("shows a call held on the person's answer as waiting, with no spinner or running clock", () => {
    const { container } = render(
      <TurnActivityRows
        activity={{
          rows: [{ kind: "tool", id: "ls", toolName: "bash", state: "running" }],
          reasoning: "",
        }}
        liveCommand={{ id: "ls", turnStartedAt: new Date(Date.now() - 6_000).toISOString() }}
        running
        heldOn="approval"
      />,
    );
    const call = screen.getByRole("button", { name: "bash, needs you: permission" });
    expect(call.closest("details")).toHaveAttribute("data-state", "waiting");
    expect(within(call).getByText("Waiting for you")).toBeVisible();
    expect(container.querySelector(".octant-spinner")).toBeNull();
    expect(container.querySelector(".turn-activity__duration")).toBeNull();
  });

  it("reads a call that Stop ended as stopped, shut, and not as a failure", () => {
    render(
      <TurnActivityRows
        activity={{
          rows: [
            {
              kind: "tool",
              id: "stopped",
              toolName: "bash",
              state: "failed",
              summary: "App-managed action was cancelled.",
            },
          ],
          reasoning: "",
        }}
        running={false}
        settled
      />,
    );
    const row = disclosure("bash, stopped");
    expect(row.open).toBe(false);
    expect(row).toHaveAttribute("data-state", "stopped");
    // The word, not a stop square that read as an unticked checkbox.
    expect(row.querySelector(".turn-activity__duration")).toHaveTextContent("Stopped");
    expect(row.querySelector(".turn-activity__status svg")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "bash, stopped" }));
    expect(within(row).getByText("You stopped this before it finished.")).toBeInTheDocument();
    expect(row).not.toHaveTextContent("App-managed");
  });
  it("reads a denied call as denied, shut and unmarked, with the reason inside", () => {
    const { container } = render(
      <TurnActivityRows
        activity={{
          rows: [
            {
              kind: "tool",
              id: "denied",
              toolName: "bash",
              argument: "bun run build",
              state: "failed",
              summary: "Denied, so it did not run. Reason: Ask Sam first.",
              durationMs: 30_000,
            },
          ],
          reasoning: "",
        }}
        running={false}
        settled
      />,
    );
    const row = container.querySelector<HTMLDetailsElement>('details[data-state="denied"]')!;
    expect(row.open).toBe(false);
    // It never ran, so the time spent on the question is not its time.
    expect(row.querySelector(".turn-activity__duration")).toHaveTextContent(/^Denied$/);
    expect(row.querySelector(".turn-activity__status svg")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^bash.*, denied$/ }));
    expect(
      within(row).getByText("Denied, so it did not run. Reason: Ask Sam first."),
    ).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/failed/i);
  });
  it("follows a stopped call's timing with the word stopped", () => {
    render(
      <TurnActivityRows
        activity={{
          rows: [
            {
              kind: "tool",
              id: "stopped-timed",
              toolName: "bash",
              state: "failed",
              summary: "App-managed action was cancelled.",
              durationMs: 14,
              waitedMs: 24_000,
            },
          ],
          reasoning: "",
        }}
        running={false}
        settled
      />,
    );
    expect(disclosure("bash, stopped").querySelector(".turn-activity__duration")).toHaveTextContent(
      /· stopped$/,
    );
  });
  it("names each tool and opens failures beside collapsed successes", () => {
    render(<TurnActivityRows activity={mixed} running={false} />);

    const bash = disclosure("Bash, done");
    const read = disclosure("Read, failed");
    const thinking = disclosure("Thinking");

    expect(bash.open).toBe(false);
    expect(screen.getByRole("button", { name: "Bash, done" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(read.open).toBe(true);
    expect(thinking.open).toBe(false);
    expect(bash).toHaveTextContent("Bash");
    expect(bash).toHaveTextContent("done");
    expect(read).toHaveTextContent("failed");
    expect(read).toHaveAttribute("data-state", "failed");
    expect(thinking).toHaveClass("turn-activity__disclosure--thinking");

    // Collapsed bodies stay in the document so in-page find can match them.
    expect(screen.getByText("exit 0")).not.toBeVisible();
    expect(screen.getByText("Check the failing suite first.")).not.toBeVisible();
    expect(screen.getByText("Path is outside the checkout.")).toBeVisible();
  });

  it("keeps a failed call marked after the person closes it", async () => {
    render(<TurnActivityRows activity={mixed} running={false} />);

    const read = disclosure("Read, failed");
    await userEvent.click(screen.getByRole("button", { name: "Read, failed" }));
    expect(read.open).toBe(false);
    expect(within(read).getByText("failed")).toBeVisible();
    expect(read.querySelector(".turn-activity__status-icon")).not.toBeNull();
  });

  it("names a collapsed task by its summary so concurrent tasks stay distinct", () => {
    render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [
            { kind: "task", id: "task-1", state: "running", summary: "Inspect types" },
            { kind: "task", id: "task-2", state: "pending", summary: "Write mapper" },
          ],
        }}
        running
      />,
    );

    const inspect = disclosure("Inspect types, running");
    const write = disclosure("Write mapper, queued");
    expect(inspect.open).toBe(false);
    expect(write.open).toBe(false);
    expect(inspect.querySelector(".turn-activity__name")).toHaveTextContent("Inspect types");
    expect(write.querySelector(".turn-activity__name")).toHaveTextContent("Write mapper");
    expect(screen.queryByRole("button", { name: "Task, running" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Task, queued" })).not.toBeInTheDocument();
  });

  it("bounds a long task summary in the collapsed accessible name", () => {
    const summary = `${"Inspect the generated mapper types ".repeat(20)}TAIL`;
    expect(summary.length).toBeGreaterThan(ACCESSIBLE_SUMMARY_LIMIT);
    render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [{ kind: "task", id: "task-1", state: "running", summary }],
        }}
        running
      />,
    );

    const button = screen.getByRole("button", { name: /Inspect the generated mapper types/ });
    const accessibleName = button.getAttribute("aria-label") ?? "";
    expect(accessibleName.length).toBeLessThanOrEqual(
      ACCESSIBLE_SUMMARY_LIMIT + ", running".length,
    );
    expect(accessibleName).not.toContain("TAIL");
    expect(button).toHaveTextContent("TAIL");
  });

  it("expands one row to its journaled summary without claiming it is arguments or output", async () => {
    const user = userEvent.setup();
    render(<TurnActivityRows activity={mixed} running={false} />);

    await user.click(screen.getByRole("button", { name: "Bash, done" }));

    const bash = disclosure("Bash, done");
    expect(bash.open).toBe(true);
    expect(within(bash).getByText("exit 0")).toBeVisible();
    expect(within(bash).queryByText("Arguments")).not.toBeInTheDocument();
    expect(within(bash).queryByText("Output")).not.toBeInTheDocument();

    expect(disclosure("Read, failed").open).toBe(true);
    expect(disclosure("Thinking").open).toBe(false);
    expect(screen.getByText("Check the failing suite first.")).not.toBeVisible();
  });

  it("does not present a provider progress message as tool arguments", async () => {
    const user = userEvent.setup();
    render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [
            {
              kind: "tool",
              id: "call-1",
              toolName: "Read",
              state: "running",
              summary: "Reading file…",
            },
          ],
        }}
        running
      />,
    );

    await user.click(screen.getByRole("button", { name: "Read, running" }));
    expect(screen.getByText("Reading file…")).toBeVisible();
    expect(screen.queryByText("Arguments")).not.toBeInTheDocument();
    expect(screen.queryByText("Output")).not.toBeInTheDocument();
  });

  it("keeps thinking visually apart from the reply and closed until opened", async () => {
    const user = userEvent.setup();
    render(<TurnActivityRows activity={mixed} running={false} />);

    const thinking = disclosure("Thinking");
    expect(thinking).toHaveClass("turn-activity__disclosure--thinking");
    expect(screen.getByText("Check the failing suite first.")).not.toBeVisible();

    await user.click(screen.getByRole("button", { name: "Thinking" }));
    expect(thinking.open).toBe(true);
    expect(screen.getByText("Check the failing suite first.")).toBeVisible();
  });

  it("does not render closed thinking as Markdown until it is opened", async () => {
    const user = userEvent.setup();
    render(<TurnActivityRows activity={{ reasoning: "Read **this** first.", rows: [] }} running />);

    const thinking = disclosure("Thinking");
    expect(thinking.querySelector("strong")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Thinking" }));
    expect(thinking.querySelector("strong")).toHaveTextContent("this");
  });

  it("remembers each row's expanded state across a streaming update", async () => {
    const user = userEvent.setup();
    const running: TurnActivity = {
      reasoning: "planning.",
      rows: [
        {
          kind: "tool",
          id: "call-1",
          toolName: "Bash",
          state: "running",
          summary: "bun run verify",
        },
      ],
    };
    const { rerender } = render(<TurnActivityRows activity={running} running />);

    await user.click(screen.getByRole("button", { name: "Bash, running" }));
    expect(disclosure("Bash, running").open).toBe(true);

    rerender(
      <TurnActivityRows
        activity={{
          reasoning: "planning.",
          rows: [
            {
              kind: "tool",
              id: "call-1",
              toolName: "Bash",
              state: "completed",
              summary: "exit 0",
            },
          ],
        }}
        running={false}
      />,
    );

    expect(disclosure("Bash, done").open).toBe(true);
    expect(screen.getByText("exit 0")).toBeVisible();
    expect(screen.queryByText("bun run verify")).not.toBeInTheDocument();
    expect(disclosure("Thinking").open).toBe(false);
  });

  it("opens a disclosure from the keyboard alone", () => {
    render(<TurnActivityRows activity={mixed} running={false} />);

    const bash = screen.getByRole("button", { name: "Bash, done" });
    bash.focus();
    expect(bash).toHaveFocus();
    fireEvent.keyDown(bash, { key: "Enter" });

    expect(disclosure("Bash, done").open).toBe(true);
    expect(bash).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("exit 0")).toBeVisible();

    fireEvent.keyDown(bash, { key: " " });
    expect(disclosure("Bash, done").open).toBe(false);
    expect(bash).toHaveAttribute("aria-expanded", "false");
  });

  it("bounds a long tool summary when expanded and lets the user see all of it", async () => {
    const user = userEvent.setup();
    const summary = `${"line\n".repeat(400)}TAIL`;
    expect(summary.length).toBeGreaterThan(TOOL_SUMMARY_PREVIEW_LIMIT);
    render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [
            {
              kind: "tool",
              id: "call-1",
              toolName: "Bash",
              state: "completed",
              summary,
            },
          ],
        }}
        running={false}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Bash, done" }));
    expect(screen.queryByText(/TAIL/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show all" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getByText(/TAIL/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Show all" })).not.toBeInTheDocument();
  });

  it("folds a settled turn's toolchain behind one summary line by default", () => {
    const settled: TurnActivity = {
      reasoning: "Check the failing suite first.",
      rows: [
        {
          kind: "tool",
          id: "call-1",
          toolName: "Bash",
          state: "completed",
          summary: "exit 0",
        },
        {
          kind: "tool",
          id: "call-2",
          toolName: "Write",
          state: "completed",
          summary: "Updated pane",
        },
      ],
    };
    render(<TurnActivityRows activity={settled} running={false} settled />);

    const fold = disclosure("Ran 1 command, edited 1 file");
    expect(fold.open).toBe(false);
    expect(screen.getByRole("button", { name: "Ran 1 command, edited 1 file" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.getByText("exit 0")).not.toBeVisible();
    expect(screen.getByText("Check the failing suite first.")).not.toBeVisible();
  });

  it("says what adjacent successes did and to which files, without folding through a failure", async () => {
    const user = userEvent.setup();
    render(
      <TurnActivityRows
        running={false}
        settled
        activity={{
          reasoning: "",
          rows: [
            { kind: "tool", id: "1", toolName: "Read", state: "completed", summary: "src/page.ts" },
            {
              kind: "tool",
              id: "2",
              toolName: "Edit",
              state: "completed",
              argument: "src/page.ts",
              summary: "Updated the page",
            },
            {
              kind: "tool",
              id: "3",
              toolName: "Read",
              state: "failed",
              summary: "File unavailable",
            },
            {
              kind: "tool",
              id: "4",
              toolName: "Read",
              state: "completed",
              summary: "src/button.ts",
            },
          ],
        }}
      />,
    );
    const first = screen.getByRole("button", { name: "Read 1 file, edited 1" });
    const failure = screen.getByRole("button", { name: "Read, failed" });
    const last = screen.getByRole("button", { name: "Read 1 file" });
    expect(first).toHaveTextContent("Read 1 file, edited 1page.ts");
    expect(first).toHaveAccessibleDescription("page.ts");
    expect(first.compareDocumentPosition(failure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(failure.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("File unavailable")).toBeVisible();
    expect(last).toHaveAccessibleDescription("button.ts");
    await user.click(first);
    await user.click(screen.getByRole("button", { name: "Edit, done" }));
    expect(screen.getByText("Updated the page")).toBeVisible();
    expect(last).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps expanded reasoning visible when a tool turn finishes", async () => {
    const user = userEvent.setup();
    const activity: TurnActivity = {
      reasoning: "Check the failing suite first.",
      rows: [
        { kind: "tool", id: "call-1", toolName: "Bash", state: "completed", summary: "exit 0" },
      ],
    };
    const { rerender } = render(<TurnActivityRows activity={activity} running />);
    await user.click(screen.getByRole("button", { name: "Thinking" }));
    expect(screen.getByText("Check the failing suite first.")).toBeVisible();
    rerender(<TurnActivityRows activity={activity} running={false} settled />);
    expect(screen.getByText("Check the failing suite first.")).toBeVisible();
    expect(disclosure("Ran 1 command").open).toBe(false);
    expect(screen.getByRole("button", { name: "Ran 1 command" })).toHaveTextContent(
      /^Ran 1 command$/,
    );
  });

  it("keeps a waiting approval row visible outside the settled fold", () => {
    render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [
            {
              kind: "tool",
              id: "call-1",
              toolName: "Read",
              state: "completed",
              summary: "ok",
            },
            {
              kind: "task",
              id: "task-1",
              state: "waiting",
              summary: "Apply the edit",
            },
          ],
        }}
        running={false}
        settled
      />,
    );

    expect(screen.getByRole("button", { name: "Apply the edit, waiting" })).toBeVisible();
    const fold = disclosure("Read 1 file");
    expect(fold.open).toBe(false);
    expect(screen.getByText("ok")).not.toBeVisible();
  });

  it("leaves a live turn unfolded even when marked settled", () => {
    render(<TurnActivityRows activity={mixed} running settled />);

    expect(screen.queryByRole("button", { name: /^Ran/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bash, done" })).toBeVisible();
  });

  it("expands one settled toolchain without re-folding another", async () => {
    const user = userEvent.setup();
    const first: TurnActivity = {
      reasoning: "",
      rows: [{ kind: "tool", id: "a", toolName: "Read", state: "completed", summary: "a" }],
    };
    const second: TurnActivity = {
      reasoning: "",
      rows: [{ kind: "tool", id: "b", toolName: "Bash", state: "completed", summary: "b" }],
    };
    render(
      <>
        <TurnActivityRows activity={first} running={false} settled />
        <TurnActivityRows activity={second} running={false} settled />
      </>,
    );

    const folds = screen.getAllByRole("button", { name: /^(Read 1 file|Ran 1 command)$/ });
    await user.click(folds[0]!);
    expect(folds[0]!.closest("details")).toHaveProperty("open", true);
    expect(folds[1]!.closest("details")).toHaveProperty("open", false);
  });
});

describe("a page a tool published", () => {
  const published: TurnActivity = {
    reasoning: "",
    rows: [
      { kind: "tool", id: "write-1", toolName: "Write", state: "completed" },
      {
        kind: "tool",
        id: "artifact-1",
        toolName: "Artifact",
        state: "completed",
        summary: "Published to claude.ai.",
        published: { url: "https://claude.ai/artifact/abc123", title: "Quarterly report" },
      },
    ],
  };

  it("stays in view as a link card after the toolchain folds, and opens in the person's browser", async () => {
    const opened: string[] = [];
    render(
      <MarkdownLinkActionsContext.Provider value={{ openExternal: (url) => opened.push(url) }}>
        <TurnActivityRows activity={published} running={false} settled />
      </MarkdownLinkActionsContext.Provider>,
    );
    const pages = screen.getByRole("list", { name: "Published pages" });
    const link = within(pages).getByRole("link", { name: /Quarterly report/ });
    expect(link).toBeVisible();
    expect(link).toHaveAttribute("href", "https://claude.ai/artifact/abc123");
    expect(link).toHaveTextContent("Published to claude.ai");
    // The page is never framed here; the link is the whole presentation.
    expect(document.querySelector("iframe")).toBeNull();
    await userEvent.click(link);
    expect(opened).toEqual(["https://claude.ai/artifact/abc123"]);
  });
});

describe("a tool row that read outside content", () => {
  const rows = (outsideContent: {
    readonly labels: ReadonlyArray<"agent-instructions" | "fake-authority">;
    readonly recordedOnly?: true;
  }): TurnActivity => ({
    reasoning: "",
    rows: [
      {
        kind: "tool",
        id: "fetch-1",
        toolName: "web-fetch",
        state: "completed",
        outsideContent,
      },
      { kind: "tool", id: "read-1", toolName: "read", state: "completed" },
    ],
  });

  it("names what Octant Shield found, in the warning role, and reads it aloud", () => {
    render(
      <TurnActivityRows
        activity={rows({ labels: ["agent-instructions", "fake-authority"] })}
        running
      />,
    );
    const row = screen.getByRole("button", { name: /^Web fetch/ });
    expect(row).toHaveAccessibleName(
      "Web fetch, done, Outside content · instructions aimed at the agent, a false claim of authority",
    );
    const tag = within(row).getByText(/^Outside content ·/).parentElement;
    expect(tag).toHaveAttribute("data-quiet", "false");
    // A row that read nothing from outside carries no tag.
    expect(
      within(screen.getByRole("button", { name: /^read/ })).queryByText(/Outside content/),
    ).toBeNull();
  });

  it("stays a quiet tag at Full access, where outside content is recorded only", () => {
    render(
      <TurnActivityRows
        activity={rows({ labels: ["agent-instructions"], recordedOnly: true })}
        running
      />,
    );
    const tag = within(screen.getByRole("button", { name: /^Web fetch/ })).getByText(
      "Outside content · instructions aimed at the agent",
    ).parentElement;
    expect(tag).toHaveAttribute("data-quiet", "true");
    expect(tag).toHaveAttribute(
      "title",
      "Outside content · instructions aimed at the agent. Recorded only at Full access.",
    );
  });

  it("marks a plain outside read quietly with no finding", () => {
    render(<TurnActivityRows activity={rows({ labels: [] })} running />);
    const tag = within(screen.getByRole("button", { name: /^Web fetch/ })).getByText(
      "Outside content",
    ).parentElement;
    expect(tag).toHaveAttribute("data-quiet", "true");
    expect(tag).toHaveAttribute("data-found", "false");
  });
});

describe("the Reply detail level", () => {
  const settledTurn: TurnActivity = {
    reasoning: "**Check** the failing suite first.\nThen read the log.",
    rows: [
      { kind: "tool", id: "call-1", toolName: "Bash", state: "completed", summary: "exit 0" },
      {
        kind: "tool",
        id: "call-2",
        toolName: "Write",
        state: "completed",
        summary: "Updated pane",
      },
    ],
  };
  const fold = "Ran 1 command, edited 1 file";

  function atLevel(level: ReplyDetailLevel, node: ReactNode) {
    return <ReplyDetailContext.Provider value={level}>{node}</ReplyDetailContext.Provider>;
  }

  it("at medium, keeps thinking folded with its first line showing and a settled turn's tool calls listed", () => {
    render(atLevel("medium", <TurnActivityRows activity={settledTurn} running={false} settled />));

    const thinking = screen.getByRole("button", { name: "Thinking" });
    expect(disclosure("Thinking").open).toBe(false);
    expect(thinking).toHaveAttribute("aria-expanded", "false");
    // The first line, without its emphasis marks, beside the name; hidden from
    // assistive technology so it is not read again when the body opens.
    const preview = within(thinking).getByText("Check the failing suite first.");
    expect(preview).toBeVisible();
    expect(preview).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("Then read the log.", { exact: false })).not.toBeVisible();

    expect(disclosure(fold).open).toBe(true);
    expect(screen.getByRole("button", { name: fold })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Bash, done" })).toBeVisible();
    expect(disclosure("Bash, done").open).toBe(false);
    expect(screen.getByText("exit 0")).not.toBeVisible();
  });

  it("at high, opens thinking, the settled tool calls, and each call's recorded result", () => {
    render(atLevel("high", <TurnActivityRows activity={settledTurn} running={false} settled />));

    expect(disclosure("Thinking").open).toBe(true);
    expect(screen.getByRole("button", { name: "Thinking" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByText("Then read the log.", { exact: false })).toBeVisible();
    expect(disclosure(fold).open).toBe(true);
    expect(disclosure("Bash, done").open).toBe(true);
    expect(screen.getByRole("button", { name: "Bash, done" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByText("exit 0")).toBeVisible();
    expect(screen.getByText("Updated pane")).toBeVisible();
  });

  it("at low, folds a settled turn and keeps thinking shut with no preview", () => {
    render(atLevel("low", <TurnActivityRows activity={settledTurn} running={false} settled />));

    expect(disclosure("Thinking").open).toBe(false);
    expect(
      within(screen.getByRole("button", { name: "Thinking" })).queryByText(
        "Check the failing suite first.",
      ),
    ).toBeNull();
    expect(disclosure(fold).open).toBe(false);
    expect(screen.getByText("exit 0")).not.toBeVisible();
  });

  it("keeps a row the person closed by hand until the level changes", async () => {
    const user = userEvent.setup();
    const turn = (summary: string): TurnActivity => ({
      reasoning: "",
      rows: [{ kind: "tool", id: "call-1", toolName: "Bash", state: "running", summary }],
    });
    const view = render(atLevel("high", <TurnActivityRows activity={turn("bun test")} running />));
    expect(disclosure("Bash, running").open).toBe(true);

    await user.click(screen.getByRole("button", { name: "Bash, running" }));
    expect(disclosure("Bash, running").open).toBe(false);

    view.rerender(
      atLevel("high", <TurnActivityRows activity={turn("bun test --watch")} running />),
    );
    expect(disclosure("Bash, running").open).toBe(false);
    expect(screen.getByRole("button", { name: "Bash, running" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    view.rerender(
      atLevel("medium", <TurnActivityRows activity={turn("bun test --watch")} running />),
    );
    view.rerender(
      atLevel("high", <TurnActivityRows activity={turn("bun test --watch")} running />),
    );
    expect(disclosure("Bash, running").open).toBe(true);
  });

  it("keeps a settled fold the person closed by hand at medium", async () => {
    const user = userEvent.setup();
    const view = render(
      atLevel("medium", <TurnActivityRows activity={settledTurn} running={false} settled />),
    );

    await user.click(screen.getByRole("button", { name: fold }));
    expect(disclosure(fold).open).toBe(false);
    view.rerender(
      atLevel("medium", <TurnActivityRows activity={settledTurn} running={false} settled />),
    );
    expect(disclosure(fold).open).toBe(false);
  });
});

describe("a routine a tool call created", () => {
  const receipt = {
    routineId: "20000000-0000-4000-8000-0000000000a1",
    name: "Demo: Workspace Summary",
    trigger: {
      kind: "weekly-local" as const,
      weekdays: [1, 2, 3, 4, 5],
      localTime: "09:00",
      timeZone: "America/Los_Angeles",
    },
    firstRunAt: "2026-11-12T17:00:00.000Z",
    paused: true,
  };
  const created = (paused: boolean): TurnActivity => ({
    reasoning: "",
    rows: [
      {
        kind: "tool",
        id: "call-routine",
        toolName: "octant_propose_routine",
        state: "completed",
        routine: { ...receipt, paused } as never,
      },
    ],
  });

  it("shows a receipt that says the routine is paused and opens it in Automation Center", async () => {
    const opened: Array<string> = [];
    render(
      <RoutineOpenContext.Provider value={(id) => opened.push(id)}>
        <TurnActivityRows activity={created(true)} running={false} settled />
      </RoutineOpenContext.Provider>,
    );
    const list = screen.getByRole("list", { name: "Created automations" });
    expect(within(list).getByText("Created automation")).toBeTruthy();
    expect(within(list).getByText("Demo: Workspace Summary")).toBeTruthy();
    expect(within(list).getByText(/· created paused$/)).toBeTruthy();
    await userEvent.click(within(list).getByRole("button", { name: "Open" }));
    expect(opened).toEqual([receipt.routineId]);
  });

  it("does not say paused for a routine the person confirmed, and offers no Open where the host cannot open one", () => {
    render(<TurnActivityRows activity={created(false)} running={false} settled />);
    const list = screen.getByRole("list", { name: "Created automations" });
    expect(within(list).queryByText(/paused/)).toBeNull();
    expect(within(list).getByText(/^Weekdays at 9:00$/)).toBeTruthy();
    expect(within(list).queryByRole("button", { name: "Open" })).toBeNull();
  });
});

describe("a tool row's kept input and output", () => {
  const oneTool: TurnActivity = {
    reasoning: "",
    rows: [{ kind: "tool", id: "call-1", toolName: "Bash", state: "completed", summary: "exit 0" }],
  };
  const recordedAt = "2026-11-12T12:00:00.000Z" as never;

  it("shows what the call was given and what it returned once its row is opened", async () => {
    const read = vi.fn(async () => [
      {
        toolCallId: "call-1",
        toolName: "Bash",
        input: { text: "ls -la", truncated: false },
        output: { text: "README.md", truncated: true },
        recordedAt,
      },
    ]);
    render(<TurnActivityRows activity={oneTool} running={false} toolCallRecords={read} />);
    expect(read).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Bash, done" }));

    expect(await screen.findByText("ls -la")).toBeVisible();
    expect(screen.getByText("README.md")).toBeVisible();
    expect(screen.getByText("Input")).toBeVisible();
    expect(screen.getByText("Output (cut to what is kept)")).toBeVisible();
    // Reading the records re-renders the rows; that must not read them again.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(read).toHaveBeenCalledOnce();
  });

  it("says the output was not kept for a call that named a protected file", async () => {
    render(
      <TurnActivityRows
        activity={oneTool}
        running={false}
        toolCallRecords={async () => [
          {
            toolCallId: "call-1",
            toolName: "Bash",
            input: { text: "cat ~/.ssh/id_ed25519", truncated: false },
            outputWithheld: "protected-path",
            recordedAt,
          },
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Bash, done" }));
    expect(await screen.findByText("cat ~/.ssh/id_ed25519")).toBeVisible();
    expect(
      screen.getByText("The output was not kept because the call named a protected file."),
    ).toBeVisible();
  });

  it("says nothing was kept for a call with no record, and that the record could not be read when the read fails", async () => {
    const { unmount } = render(
      <TurnActivityRows activity={oneTool} running={false} toolCallRecords={async () => []} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Bash, done" }));
    expect(await screen.findByText("No input or output was kept for this call.")).toBeVisible();
    unmount();

    render(
      <TurnActivityRows
        activity={oneTool}
        running={false}
        toolCallRecords={async () => {
          throw new Error("refused");
        }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Bash, done" }));
    expect(
      await screen.findByText("The kept input and output could not be read from this window."),
    ).toBeVisible();
  });

  it("draws no input or output where the surface keeps no records", async () => {
    render(<TurnActivityRows activity={oneTool} running={false} />);
    await userEvent.click(screen.getByRole("button", { name: "Bash, done" }));
    expect(screen.getByText("exit 0")).toBeVisible();
    expect(screen.queryByText(/kept/)).toBeNull();
  });
});

describe("a run of reads and searches", () => {
  const looks: TurnActivity = {
    reasoning: "",
    rows: [
      { kind: "tool", id: "a", toolName: "Read", state: "completed", summary: "a.ts" },
      { kind: "tool", id: "b", toolName: "Read", state: "completed", summary: "b.ts" },
      { kind: "tool", id: "c", toolName: "Grep", state: "completed", summary: "needle" },
      { kind: "tool", id: "d", toolName: "Edit", state: "completed", summary: "changed" },
    ],
  };

  it("draws as one row that opens onto the individual rows, shut at low", async () => {
    const user = userEvent.setup();
    render(<TurnActivityRows activity={looks} running={false} />);

    const group = disclosure("Read 2 files, searched 1 time, done");
    expect(group.open).toBe(false);
    expect(screen.getByRole("button", { name: "Edit, done" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Read 2 files, searched 1 time, done" }));
    expect(group.open).toBe(true);
    expect(within(group).getAllByRole("button", { name: /^(Read|Grep), done$/ })).toHaveLength(3);
  });

  it("leaves a running search visible beside completed reads", () => {
    render(
      <TurnActivityRows
        running
        activity={{
          reasoning: "",
          rows: [
            ...looks.rows.slice(0, 2),
            {
              kind: "tool",
              id: "next",
              toolName: "Grep",
              state: "running",
              argument: "focus",
              summary: "Searching",
            },
          ],
        }}
      />,
    );
    expect(screen.getByRole("button", { name: "Grep, running" })).toBeVisible();
    expect(disclosure("Grep, running").querySelector("[data-preview]")).toHaveAttribute(
      "data-preview",
      "focus",
    );
    expect(disclosure("Read 2 files, done").open).toBe(false);
  });

  it("reads unfinished in a settled turn when its calls never ended", () => {
    const cut: TurnActivity = {
      reasoning: "",
      rows: [
        { kind: "tool", id: "a", toolName: "Read", state: "running" },
        { kind: "tool", id: "b", toolName: "Grep", state: "started" },
      ],
    };
    render(<TurnActivityRows activity={cut} running={false} settled />);
    expect(screen.getByRole("button", { name: "Read, unfinished" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Grep, unfinished" })).toBeVisible();
  });

  it("stays open while one of its calls failed", () => {
    const failedLook: TurnActivity = {
      reasoning: "",
      rows: [
        { kind: "tool", id: "a", toolName: "Read", state: "completed" },
        { kind: "tool", id: "b", toolName: "Read", state: "failed" },
      ],
    };
    render(<TurnActivityRows activity={failedLook} running={false} />);
    expect(disclosure("Read, failed").open).toBe(true);
  });

  it("keeps the open state a lone read had when a second look joins it", async () => {
    const user = userEvent.setup();
    const one: TurnActivity = {
      reasoning: "",
      rows: [{ kind: "tool", id: "a", toolName: "Read", state: "completed", summary: "a.ts" }],
    };
    const { rerender } = render(<TurnActivityRows activity={one} running />);
    await user.click(screen.getByRole("button", { name: "Read, done" }));
    rerender(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [...one.rows, { kind: "tool", id: "b", toolName: "Grep", state: "running" }],
        }}
        running
      />,
    );
    expect(disclosure("Read, done").open).toBe(true);
    expect(screen.getByRole("button", { name: "Grep, running" })).toBeVisible();
  });

  it("lists its rows at medium", () => {
    render(
      <ReplyDetailContext.Provider value="medium">
        <TurnActivityRows activity={looks} running={false} />
      </ReplyDetailContext.Provider>,
    );
    expect(disclosure("Read 2 files, searched 1 time, done").open).toBe(true);
  });

  it("names a folded file whose name has spaces, and no result that is not a file", () => {
    const read = (id: string, summary: string) =>
      ({ kind: "tool", id, toolName: "Read", state: "completed", summary }) as const;
    render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [
            read("a", "Risks.md"),
            read("b", "Read: Launch plan.md"),
            { ...read("c", "Read the file"), argument: "Meeting notes.md" },
            read("d", "Opened the file notes.md"),
          ],
        }}
        running={false}
        settled
      />,
    );
    // A read whose words name no file still counts as one.
    expect(screen.getByRole("button", { name: "Read 4 files" })).toHaveAccessibleDescription(
      "Risks.md, Launch plan.md +1",
    );
  });

  it("counts what the settled turn did in the fold's summary", () => {
    render(<TurnActivityRows activity={looks} running={false} settled />);
    expect(
      screen.getByRole("button", { name: "Read 2 files, searched 1 time, edited 1 file" }),
    ).toBeVisible();
  });
});

describe("activity row marks and names", () => {
  it("leads each row with an icon for its kind and ends it with a reserved status slot", () => {
    render(<TurnActivityRows activity={mixed} running={false} />);
    const bash = disclosure("Bash, done");
    const read = disclosure("Read, failed");
    expect(bash.querySelector("svg.turn-activity__kind-icon")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(bash.querySelector("svg.turn-activity__kind-icon")).not.toBe(
      read.querySelector("svg.turn-activity__kind-icon"),
    );
    expect(disclosure("Thinking").querySelector("svg.turn-activity__kind-icon")).not.toBeNull();
    for (const row of [bash, read]) {
      expect(
        row.querySelector(".turn-activity__status svg.turn-activity__status-icon"),
      ).not.toBeNull();
    }
  });

  it("never shows a raw internal tool name", () => {
    render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [{ kind: "tool", id: "p", toolName: "provider-tool", state: "completed" }],
        }}
        running={false}
      />,
    );
    expect(screen.getByRole("button", { name: "Provider tool, done" })).toBeInTheDocument();
    expect(screen.queryByText("provider-tool")).not.toBeInTheDocument();
  });

  it("shows the measured reasoning total without a disclosure when no text was kept", () => {
    const { container } = render(
      <TurnActivityRows
        activity={{ reasoning: "", reasoningMs: 12_000, rows: [] }}
        running={false}
        settled
      />,
    );
    expect(screen.getByText("Thought for 12s")).toBeInTheDocument();
    // No button, no empty disclosure: there is nothing to open onto.
    expect(container.querySelector("details.turn-activity__disclosure--thinking")).toBeNull();
    expect(screen.queryByRole("button", { name: /Thought/ })).toBeNull();
  });

  it("draws the timed reasoning row beside the turn's tool rows", () => {
    const { container } = render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          reasoningMs: 3_000,
          rows: [{ kind: "tool", id: "r", toolName: "Read", state: "completed" }],
        }}
        running={false}
        settled
      />,
    );
    expect(screen.getByText("Thought for 3s")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Read, done" })).toBeInTheDocument();
    expect(container.querySelector("details.turn-activity__disclosure--thinking")).toBeNull();
  });

  it("says how long a call waited and ran when the turn recorded it", () => {
    render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [
            {
              kind: "tool",
              id: "w",
              toolName: "Read",
              state: "completed",
              durationMs: 2_000,
              waitedMs: 240_000,
            },
          ],
        }}
        running={false}
        settled
      />,
    );
    expect(screen.getByText("waited 4m · ran 2s")).toBeInTheDocument();
  });

  it("leaves out a time of nothing and a summary that only repeats the state", async () => {
    const { container } = render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [
            {
              kind: "tool",
              id: "quick",
              toolName: "Read",
              state: "completed",
              summary: "Tool completed.",
              durationMs: 0,
            },
          ],
        }}
        running={false}
        settled
      />,
    );
    expect(container.querySelector(".turn-activity__duration")).toBeEmptyDOMElement();
    await userEvent.click(screen.getByRole("button", { name: "Read 1 file" }));
    await userEvent.click(screen.getByRole("button", { name: "Read, done" }));
    expect(container).not.toHaveTextContent("Tool completed.");
    expect(screen.getByText("Nothing more was recorded for this call.")).toBeVisible();
  });

  it("keeps a call's time on the row's own line, timed or not", () => {
    const timed = render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [
            { kind: "tool", id: "a", toolName: "Read", state: "completed", durationMs: 2_000 },
          ],
        }}
        running={false}
        settled
      />,
    );
    const timedRow = timed.container.querySelector(".turn-activity__disclosure");
    expect(timedRow).not.toBeNull();
    // The suffix is inline text inside the row's existing line, so a call
    // gaining a duration adds no second line and can never grow its height.
    expect(timed.container.querySelector(".turn-activity__duration")).toHaveTextContent("2.0 s");
    const untimed = render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [{ kind: "tool", id: "a", toolName: "Read", state: "completed" }],
        }}
        running={false}
        settled
      />,
    );
    // Same disclosure structure either way: no extra block beside the row.
    expect(untimed.container.querySelectorAll("details")).toHaveLength(
      timed.container.querySelectorAll("details").length,
    );
    expect(untimed.container.querySelectorAll("summary")).toHaveLength(
      timed.container.querySelectorAll("summary").length,
    );
  });

  it("says how long thinking took when the turn recorded it", () => {
    render(
      <TurnActivityRows
        activity={{ reasoning: "Weighing options.", rows: [], reasoningMs: 12_000 }}
        running={false}
      />,
    );
    expect(screen.getByRole("button", { name: "Thought for 12s" })).toBeInTheDocument();
  });
});

describe("the tool list", () => {
  const ran: TurnActivity = {
    reasoning: "",
    rows: [
      ...["a", "b", "c"].map((id) => ({
        kind: "tool" as const,
        id,
        toolName: "Bash",
        state: "completed" as const,
        summary: `npm test ${id}\nmore output`,
        durationMs: 3_200,
      })),
      { kind: "tool", id: "r", toolName: "Read", state: "completed", summary: "src/app/main.ts" },
      { kind: "tool", id: "e", toolName: "Edit", state: "running", summary: "src/app/main.ts" },
      { kind: "tool", id: "s", toolName: "Grep", state: "completed" },
      { kind: "tool", id: "w", toolName: "WebFetch", state: "completed" },
      { kind: "tool", id: "m", toolName: "mcp__x__y", state: "completed" },
    ],
  };

  it("says in one sentence what a folded group did, in the order the work began", () => {
    render(
      <TurnActivityRows
        activity={{ ...ran, rows: ran.rows.filter((row) => row.id !== "e") }}
        running={false}
        settled
      />,
    );
    const group = screen.getByRole("button", {
      name: "Ran 3 commands, read 1 file, searched 1 time, made 1 web request, made 1 connector call",
    });
    // The whole sentence is what is drawn too; a narrow row cuts its end.
    expect(group.querySelector(".turn-activity__name")).toHaveTextContent(/^Ran 3 commands,/);
    expect(group.querySelector(".turn-activity__name")).toHaveTextContent(/1 connector call$/);
    expect(group.querySelector(".turn-activity__files")).toHaveTextContent("main.ts");
  });
  it("counts a file a folded group read and changed once for each", () => {
    render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: ["Read", "Read", "Edit", "Edit"].map((toolName, index) => ({
            kind: "tool",
            id: String(index),
            toolName,
            state: "completed",
            argument: index === 3 ? "src/app/other.ts" : "src/app/main.ts",
          })),
        }}
        running={false}
        settled
      />,
    );
    expect(screen.getByRole("button", { name: "Read 1 file, edited 2" })).toBeVisible();
  });
  it("gives each call one row with its first line and its duration, and keeps its mark reserved", () => {
    const { container } = render(<TurnActivityRows activity={ran} running />);
    const row = container.querySelector('details[data-kind="tool"]') as HTMLElement;
    expect(row.querySelector(".turn-activity__preview--call")).toHaveAttribute(
      "data-preview",
      "npm test a",
    );
    expect(row.querySelector(".turn-activity__duration")).toHaveTextContent("3.2 s");
    const file = disclosure("Read, done");
    expect(file.querySelector(".turn-activity__preview--call")).toHaveAttribute(
      "data-preview",
      "main.ts",
    );
    // A call with nothing to preview still draws the slot and the status mark.
    const bare = disclosure("Grep, done");
    expect(bare.querySelector(".turn-activity__preview--call")).not.toHaveAttribute("data-preview");
    expect(bare.querySelector(".turn-activity__status svg")).not.toBeNull();
  });
});

describe("a Canvas preview's row", () => {
  const preview = { canvasId: "canvas-1", versionId: "version-3" };
  const activity: TurnActivity = {
    reasoning: "",
    rows: [
      {
        kind: "tool",
        id: "preview-1",
        toolName: "octant_canvas",
        state: "completed",
        summary: "Previewed the artifact.",
        canvasPreview: preview,
      },
    ],
  };

  it("draws the previewed version only once the person opens the row", async () => {
    const draw = vi.fn(() => <p>Previewed version</p>);
    render(<TurnActivityRows activity={activity} canvasPreview={draw} running={false} />);
    expect(draw).not.toHaveBeenCalled();
    expect(screen.queryByText("Previewed version")).toBeNull();

    const row = screen
      .getAllByRole("button")
      .find(
        (button) =>
          button.closest("details")?.querySelector(".turn-activity__body") !== null &&
          (button.getAttribute("aria-label") ?? "").length > 0 &&
          button.closest("details")?.getAttribute("data-kind") === "tool",
      );
    if (row === undefined) throw new Error("No tool row");
    await userEvent.click(row);

    expect(draw).toHaveBeenCalledWith(preview);
    expect(screen.getByText("Previewed version")).toBeTruthy();
  });
});

describe("the quiet Reply detail levels", () => {
  const shieldDenial = {
    kind: "review" as const,
    id: "review-deny",
    summary: "bash: rm -rf build",
    decision: {
      reviewer: "provider" as const,
      verdict: "deny" as const,
      reason: "Deletes outside the task.",
      decidedAt: "2026-10-31T00:00:00.000Z" as never,
    },
  };
  const turn: TurnActivity = {
    reasoning: "Check the failing suite first.",
    rows: [
      { kind: "tool", id: "call-1", toolName: "Bash", state: "completed", summary: "exit 0" },
      {
        kind: "tool",
        id: "call-2",
        toolName: "Read",
        state: "failed",
        summary: "Path is outside the checkout.",
      },
      { kind: "tool", id: "call-3", toolName: "Write", state: "completed", summary: "Saved" },
      shieldDenial,
      { kind: "task", id: "task-1", state: "waiting", summary: "Choose a branch" },
    ],
  };

  function atLevel(level: ReplyDetailLevel, node: ReactNode, findOpen = false) {
    return (
      <RevealHiddenStepsContext.Provider value={findOpen}>
        <ReplyDetailContext.Provider value={level}>{node}</ReplyDetailContext.Provider>
      </RevealHiddenStepsContext.Provider>
    );
  }

  it("Failures only hides a successful call and keeps a failed one", async () => {
    const user = userEvent.setup();
    render(atLevel("failures", <TurnActivityRows activity={turn} running={false} settled />));

    expect(screen.getByRole("button", { name: /^Read, failed/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Bash/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Write/ })).toBeNull();
    expect(screen.getByRole("note")).toHaveTextContent("Denied by the provider's review");
    // Thinking stays, folded as at Low; only the succeeded calls are hidden.
    expect(screen.getByRole("button", { name: "Thinking" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "2 steps hidden" }));
    // Opened, every step is in sight, and what was in sight stays there.
    expect(screen.getByRole("button", { name: /^Bash/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Write/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Read, failed/ })).toBeVisible();
    expect(screen.getByRole("note")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Hide steps" }));
    expect(screen.queryByRole("button", { name: /^Bash/ })).toBeNull();
  });

  it("Failures only shows a call while it runs", () => {
    const running: TurnActivity = {
      reasoning: "",
      rows: [
        { kind: "tool", id: "call-1", toolName: "Bash", state: "completed", summary: "exit 0" },
        { kind: "tool", id: "call-2", toolName: "Read", state: "running", summary: "a.ts" },
      ],
    };
    render(atLevel("failures", <TurnActivityRows activity={running} running />));
    expect(screen.getByRole("button", { name: /^Read/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Bash/ })).toBeNull();
  });

  it("Answers only keeps reviewer decisions, failed calls and a task waiting on the person", () => {
    render(atLevel("answers", <TurnActivityRows activity={turn} running={false} settled />));

    // A reviewer's decision, a failed call, and a task waiting on the person stay.
    expect(screen.getByRole("note")).toHaveTextContent("Denied by the provider's review");
    expect(screen.getByRole("button", { name: /^Read, failed/ })).toBeVisible();
    expect(screen.getAllByText("Choose a branch")[0]).toBeVisible();
    // Thinking and the succeeded calls wait behind one line.
    expect(screen.queryByRole("button", { name: "Thinking" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Bash/ })).toBeNull();
    expect(screen.getByRole("button", { name: "3 steps hidden" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("keeps a failed call and a decision in sight at a quiet level when nothing else is hidden", () => {
    const onlyFailures: TurnActivity = {
      reasoning: "",
      rows: [
        { kind: "tool", id: "call-2", toolName: "Read", state: "failed", summary: "Denied." },
        shieldDenial,
      ],
    };
    for (const level of ["failures", "answers"] as const) {
      const view = render(
        atLevel(level, <TurnActivityRows activity={onlyFailures} running={false} settled />),
      );
      expect(screen.getByRole("button", { name: /^Read, failed/ })).toBeVisible();
      expect(screen.getByRole("note")).toBeVisible();
      expect(screen.queryByRole("button", { name: /steps hidden/ })).toBeNull();
      view.unmount();
    }
  });

  it("puts opened steps away again when the thread changes to another quiet level", async () => {
    const user = userEvent.setup();
    const view = render(
      atLevel("failures", <TurnActivityRows activity={turn} running={false} settled />),
    );
    await user.click(screen.getByRole("button", { name: "2 steps hidden" }));
    expect(screen.getByRole("button", { name: /^Bash/ })).toBeVisible();
    view.rerender(atLevel("answers", <TurnActivityRows activity={turn} running={false} settled />));
    expect(screen.queryByRole("button", { name: /^Bash/ })).toBeNull();
    expect(screen.getByRole("button", { name: "3 steps hidden" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("Answers only keeps a waiting subagent of a turn with no tool rows and hides a finished one", async () => {
    const user = userEvent.setup();
    const controller: ChildRunStatusController = {
      observations: [
        observedChildFixture({
          observationId: "done",
          childAgentId: "child-done",
          task: "Inspect parser",
          lifecycleStatus: "completed",
        }),
        observedChildFixture({
          observationId: "asks",
          childAgentId: "child-asks",
          task: "Pick a fixture",
          lifecycleStatus: "waiting",
        }),
      ],
      observationsTruncated: false,
      entries: [],
      summary: buildChildRunStatusSummary([]),
      status: "ready",
      reconnecting: false,
      busy: false,
      errorMessage: undefined,
      stopAll: async () => true,
      cancelRun: async () => true,
      acknowledge: async () => {},
      refresh: () => {},
    };
    render(
      <ThreadSubagentsContext.Provider value={controller}>
        {atLevel(
          "answers",
          <TurnActivityRows
            activity={NO_TURN_ACTIVITY}
            running={false}
            settled
            subagents={{ from: "2026-09-26T09:00:00.000Z" }}
          />,
        )}
      </ThreadSubagentsContext.Provider>,
    );
    const list = screen.getByRole("list", { name: "Agents" });
    expect(within(list).getByText("Pick a fixture")).toBeVisible();
    expect(within(list).queryByText("Inspect parser")).toBeNull();
    await user.click(screen.getByRole("button", { name: "1 step hidden" }));
    expect(screen.getByText("Inspect parser")).toBeVisible();
  });

  it.each([
    { keepWorkingSubagents: true, shown: ["Pick a fixture", "Trace the parser"], hidden: "1 step" },
    { keepWorkingSubagents: false, shown: ["Pick a fixture"], hidden: "2 steps" },
  ])(
    "Answers only lists a working subagent only where nothing else says the thread waits on it ($keepWorkingSubagents)",
    ({ keepWorkingSubagents, shown, hidden }) => {
      const child = (
        id: string,
        task: string,
        lifecycleStatus: "completed" | "running" | "waiting",
      ) => observedChildFixture({ observationId: id, childAgentId: id, task, lifecycleStatus });
      const controller: ChildRunStatusController = {
        observations: [
          child("done", "Inspect parser", "completed"),
          child("asks", "Pick a fixture", "waiting"),
          child("works", "Trace the parser", "running"),
        ],
        observationsTruncated: false,
        entries: [],
        summary: buildChildRunStatusSummary([]),
        status: "ready",
        reconnecting: false,
        busy: false,
        errorMessage: undefined,
        stopAll: async () => true,
        cancelRun: async () => true,
        acknowledge: async () => {},
        refresh: () => {},
      };
      render(
        <ThreadSubagentsContext.Provider value={controller}>
          {atLevel(
            "answers",
            <TurnActivityRows
              activity={NO_TURN_ACTIVITY}
              keepWorkingSubagents={keepWorkingSubagents}
              running={false}
              settled
              subagents={{ from: "2026-09-26T09:00:00.000Z" }}
            />,
          )}
        </ThreadSubagentsContext.Provider>,
      );
      const list = screen.getByRole("list", { name: "Agents" });
      expect(
        [...list.querySelectorAll(".turn-subagents__name")].map((name) => name.textContent),
      ).toEqual(shown);
      expect(screen.getByRole("button", { name: `${hidden} hidden` })).toBeVisible();
    },
  );

  it("Find reveals hidden steps", () => {
    render(atLevel("answers", <TurnActivityRows activity={turn} running={false} settled />, true));
    expect(screen.getByRole("button", { name: "Thinking" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Bash/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /steps hidden/ })).toBeNull();
    // The rows are in the document for Find to match, folded as at Low.
    expect(screen.getByText("exit 0")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Bash/ })).toBeVisible();
  });
});

describe("a turn that kept only its earliest steps", () => {
  const toolRows = (count: number): TurnActivity["rows"] =>
    Array.from({ length: count }, (_, index) => ({
      kind: "tool" as const,
      id: `call-${index}`,
      toolName: "Read",
      state: "completed" as const,
      summary: `file ${index}`,
    }));

  it("says how many steps were kept out of how many the turn made, and links to the setting only where it can be changed", async () => {
    const cut: TurnActivity = {
      rows: toolRows(64),
      reasoning: "",
      truncated: true,
      skippedSteps: 36,
    };
    const openSettings = vi.fn();
    const { unmount } = render(
      <ToolStepSettingsContext.Provider value={openSettings}>
        <TurnActivityRows activity={cut} running={false} />
      </ToolStepSettingsContext.Provider>,
    );
    expect(screen.getByText(/64 of 100 steps kept/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Keep more in Settings" }));
    expect(openSettings).toHaveBeenCalledTimes(1);
    unmount();

    render(<TurnActivityRows activity={cut} running={false} />);
    expect(screen.getByText(/64 of 100 steps kept/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Keep more in Settings" })).toBeNull();
  });

  it("keeps the earlier wording when the host sent no count", () => {
    render(
      <TurnActivityRows
        activity={{ rows: toolRows(64), reasoning: "", truncated: true }}
        running={false}
      />,
    );
    expect(screen.getByText(/Earliest steps kept/)).toBeVisible();
    expect(screen.queryByText(/\d+ of \d+ steps kept/)).toBeNull();
  });

  it("lists every kept step of a reopened turn when the person asks to show all steps", async () => {
    const loadAllSteps = vi.fn(async () => ({
      rows: toolRows(300).map((row) => ({ ...row, toolName: "Bash" })),
      reasoning: "",
    }));
    render(
      <TurnActivityRows
        activity={{ rows: toolRows(64), reasoning: "", truncated: true }}
        loadAllSteps={loadAllSteps}
        running={false}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Show all steps" }));
    expect(loadAllSteps).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getAllByText("Bash")).toHaveLength(300));
    expect(screen.queryByRole("button", { name: "Show all steps" })).toBeNull();
    expect(screen.queryByText(/Earliest steps kept/)).toBeNull();
  });

  it("offers Show all steps only once the turn has finished, so a running turn keeps its live steps", () => {
    const loadAllSteps = vi.fn(async () => ({ rows: toolRows(300), reasoning: "" }));
    const view = render(
      <TurnActivityRows
        activity={{ rows: toolRows(64), reasoning: "", truncated: true }}
        loadAllSteps={loadAllSteps}
        running
      />,
    );
    expect(screen.queryByRole("button", { name: "Show all steps" })).toBeNull();

    view.rerender(
      <TurnActivityRows
        activity={{ rows: toolRows(64), reasoning: "", truncated: true }}
        loadAllSteps={loadAllSteps}
        running={false}
      />,
    );
    expect(screen.getByRole("button", { name: "Show all steps" })).toBeVisible();
  });

  it("keeps the keyboard on Show all steps while it reads and after a failure, then on the steps", async () => {
    const reads: Array<{ resolve: (activity: TurnActivity) => void; reject: () => void }> = [];
    const loadAllSteps = vi.fn(
      () =>
        new Promise<TurnActivity>((resolve, reject) => {
          reads.push({ resolve, reject: () => reject(new Error("refused")) });
        }),
    );
    render(
      <TurnActivityRows
        activity={{ rows: toolRows(64), reasoning: "", truncated: true }}
        loadAllSteps={loadAllSteps}
        running={false}
      />,
    );
    const user = userEvent.setup();
    const link = screen.getByRole("button", { name: "Show all steps" });
    link.focus();
    await user.keyboard("{Enter}");

    expect(document.activeElement).toBe(link);
    expect(link).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Loading steps");
    await user.keyboard("{Enter}");
    expect(loadAllSteps).toHaveBeenCalledTimes(1);

    await act(async () => reads[0]?.reject());
    expect(document.activeElement).toBe(link);
    expect(link).not.toHaveAttribute("aria-disabled");
    expect(screen.getByRole("status")).toHaveTextContent("Could not load the steps");

    await user.keyboard("{Enter}");
    expect(loadAllSteps).toHaveBeenCalledTimes(2);
    await act(async () => reads[1]?.resolve({ rows: toolRows(300), reasoning: "" }));
    expect(screen.queryByRole("button", { name: "Show all steps" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Steps" }));
  });

  it("leaves focus where the person moved it while the steps were being read", async () => {
    let finish: ((activity: TurnActivity) => void) | undefined;
    render(
      <>
        <button type="button">Elsewhere</button>
        <TurnActivityRows
          activity={{ rows: toolRows(64), reasoning: "", truncated: true }}
          loadAllSteps={() =>
            new Promise<TurnActivity>((resolve) => {
              finish = resolve;
            })
          }
          running={false}
        />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Show all steps" }));
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    await act(async () => finish?.({ rows: toolRows(300), reasoning: "" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Elsewhere" }));
  });
});

describe("a reply written around its calls", () => {
  const text = "I will look.\n\nFound it.\n\nDone.";
  const call = (id: string, before: string, state: "completed" | "running" = "completed") =>
    ({
      kind: "tool",
      id,
      toolName: "Bash",
      state,
      summary: `run ${id}`,
      replyBytes: before.length,
    }) as const;
  const rows = [
    call("a", "I will look."),
    call("b", "I will look."),
    call("c", "I will look.\n\nFound it."),
  ];
  const draw = (words: string, section: number) => (
    <p data-testid="words" key={section}>
      {words.trim()}
    </p>
  );
  const order = () =>
    [...document.querySelectorAll('[data-testid="words"], .turn-activity')].map((element) =>
      element.classList.contains("turn-activity")
        ? (element.querySelector("summary")?.getAttribute("aria-label") ?? "")
        : element.textContent,
    );

  it("stands each group of calls after the words it followed", () => {
    render(
      <TurnActivityRows
        activity={{ reasoning: "", rows }}
        reply={{ text, draw }}
        running={false}
        settled
      />,
    );
    expect(order()).toEqual([
      "I will look.",
      "Ran 2 commands",
      "Found it.",
      "Ran 1 command",
      "Done.",
    ]);
  });

  it("folds a group once words follow it, so the turn's end moves nothing", () => {
    const { rerender } = render(
      <TurnActivityRows
        activity={{ reasoning: "", rows }}
        reply={{ text, draw }}
        running
        settled={false}
      />,
    );
    const live = order();
    rerender(
      <TurnActivityRows
        activity={{ reasoning: "", rows }}
        reply={{ text, draw }}
        running={false}
        settled
      />,
    );
    expect(order()).toEqual(live);
  });

  it("offers hidden steps once for the turn, and opens them in their places", async () => {
    render(
      <ReplyDetailContext value="answers">
        <TurnActivityRows
          activity={{ reasoning: "", rows }}
          reply={{ text, draw }}
          running={false}
          settled
        />
      </ReplyDetailContext>,
    );
    await userEvent.click(screen.getByRole("button", { name: "3 steps hidden" }));
    expect(order().slice(1)).toEqual([
      "I will look.",
      "Bash, done",
      "Found it.",
      "Bash, done",
      "Done.",
    ]);
  });

  it("stands each agent under the call that started it, not under a later look at it", () => {
    const at = (second: string) => `2026-09-26T10:00:${second}.000Z`;
    const agents = (id: string, before: string, from: string, to: string) => ({
      ...call(id, before),
      toolName: "mcp__octant__octant_agents",
      ran: { startedAt: at(from), endedAt: at(to) },
    });
    const child = (id: string, second: string) =>
      observedChildFixture({
        observationId: id,
        childAgentId: id,
        task: `Task ${id}`,
        firstObservedAt: at(second) as never,
      });
    const controller: ChildRunStatusController = {
      observations: [child("one", "05"), child("two", "15")],
      observationsTruncated: false,
      entries: [],
      summary: buildChildRunStatusSummary([]),
      status: "ready",
      reconnecting: false,
      busy: false,
      errorMessage: undefined,
      stopAll: async () => true,
      cancelRun: async () => true,
      acknowledge: async () => {},
      refresh: () => {},
    };
    render(
      <ThreadSubagentsContext.Provider value={controller}>
        <TurnActivityRows
          activity={{
            reasoning: "",
            rows: [
              agents("first", "I will look.", "04", "06"),
              agents("second", "I will look.\n\nFound it.", "14", "16"),
              agents("wait", text, "20", "30"),
            ],
          }}
          reply={{ text, draw }}
          running={false}
          settled
          subagents={{ from: "2026-09-26T09:00:00.000Z" }}
        />
      </ThreadSubagentsContext.Provider>,
    );
    expect(
      [...document.querySelectorAll('[data-testid="words"], .turn-subagents__name')].map(
        (element) => element.textContent,
      ),
    ).toEqual(["I will look.", "Task one", "Found it.", "Task two", "Done."]);
  });

  it("stands an answer where its question was asked, with no call beside it", () => {
    render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [
            {
              ...rows[0]!,
              id: "your-answer:ask-1",
              toolName: "your-answer",
              summary: "Keep the old name?\tYes",
            },
          ],
        }}
        reply={{ text, draw }}
        running={false}
        settled
      />,
    );
    const answers = screen.getByRole("list", { name: "Your answers" });
    const after = (node: Element) =>
      (answers.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(screen.getAllByTestId("words").map(after)).toEqual([false, true]);
  });

  it("stands what an artifact call made right under it", () => {
    render(
      <TurnActivityRows
        activity={{
          reasoning: "",
          rows: [{ ...rows[0]!, toolName: "octant_canvas" }, rows[2]!],
        }}
        made={<p data-testid="words">Artifact card</p>}
        reply={{ text, draw }}
        running={false}
        settled
      />,
    );
    expect(order()).toEqual([
      "I will look.",
      "Worked on an artifact",
      "Artifact card",
      "Found it.",
      "Ran 1 command",
      "Done.",
    ]);
  });
});
